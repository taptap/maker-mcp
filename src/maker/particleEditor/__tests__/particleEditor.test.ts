import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createCanvasZip } from '../../canvas/zipArchive.js';
import { projectParticleBundle } from '../../console/particleFiles.js';
import { readParticleEditorAsset } from '../assets.js';
import { parseCascadeDoc, summarizeEmitters } from '../cascadeXml.js';
import { handleParticleEditorApi, serveParticleEditor } from '../routes.js';
import {
  deleteDraft,
  getWorkingScene,
  importParticleEditorZip,
  listDrafts,
  listProjectEditorEffects,
  readDraft,
  readProjectEditorScene,
  renameDraft,
  resolveParticleEditorDataDir,
  saveDraft,
  saveEditedParticleEffect,
  saveWorkingScene,
} from '../store.js';

describe('particleEditor store and routes', () => {
  let root: string;
  let dataDir: string;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maker-particle-editor-')));
    dataDir = resolveParticleEditorDataDir(root);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('persists project-scoped working scene and drafts with full CRUD lifecycle', () => {
    const scope = 'project:test-' + Date.now();
    expect(getWorkingScene(scope, dataDir).persisted).toBe(false);

    const sampleScene = { name: '星蚀测试', clips: [{ id: 'c1', asset: 'ultra-fireball' }] };
    const saved = saveWorkingScene(scope, dataDir, sampleScene, 'ui');
    expect(saved.rev).toBeGreaterThan(1);

    const loaded = getWorkingScene(scope, dataDir);
    expect(loaded.persisted).toBe(true);
    expect(loaded.scene).toEqual(sampleScene);

    const created = saveDraft(dataDir, undefined, '初版草稿', sampleScene);
    expect(listDrafts(dataDir)).toEqual([
      expect.objectContaining({ id: created.id, name: '初版草稿' }),
    ]);

    const readBack = readDraft(dataDir, created.id);
    expect(readBack.name).toBe('初版草稿');
    expect(readBack.scene).toEqual(sampleScene);

    const renamed = renameDraft(dataDir, created.id, '终版草稿');
    expect(renamed.name).toBe('终版草稿');
    expect(listDrafts(dataDir)[0].name).toBe('终版草稿');

    expect(deleteDraft(dataDir, created.id)).toEqual({ deleted: true });
    expect(listDrafts(dataDir)).toEqual([]);
  });

  test('imports exported ZIP safely into assets/effects/<slug> and lists/reads scene.json', async () => {
    const scenePayload = { name: '烈焰斩', clips: [{ id: 'clip-1', asset: 'urhox-fire' }] };
    const zipBlob = await createCanvasZip([
      { name: 'scene.json', blob: new Blob([JSON.stringify(scenePayload)]) },
      { name: 'Effects/Composition.lua', blob: new Blob(['return {}']) },
      { name: 'Effects/ParticleEffects/emitter_1.xml', blob: new Blob(['<particleeffect/>']) },
    ]);
    const zipBytes = Buffer.from(await zipBlob.arrayBuffer());

    const imported = await importParticleEditorZip(root, 'flame-slash', zipBytes);
    expect(imported).toEqual({
      path: 'assets/effects/flame-slash',
      count: 3,
      scenePath: 'assets/effects/flame-slash/scene.json',
    });

    const listed = listProjectEditorEffects(root);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      slug: 'flame-slash',
      name: '烈焰斩',
      scenePath: 'assets/effects/flame-slash/scene.json',
    });

    expect(readProjectEditorScene(root, 'assets/effects/flame-slash/scene.json')).toEqual(
      scenePayload
    );

    // Duplicate directory name must fail with 409.
    await expect(importParticleEditorZip(root, 'flame-slash', zipBytes)).rejects.toMatchObject({
      status: 409,
    });
  });

  test('rejects invalid slugs and disallowed file extensions during ZIP import', async () => {
    const badZipBlob = await createCanvasZip([
      { name: 'script.sh', blob: new Blob(['#!/bin/sh\necho hi']) },
    ]);
    const badZip = Buffer.from(await badZipBlob.arrayBuffer());
    await expect(importParticleEditorZip(root, '../escape', badZip)).rejects.toThrow();
    await expect(importParticleEditorZip(root, 'bad-ext', badZip)).rejects.toThrow();
  });

  test('static asset reader blocks path traversal and serves effect.html', async () => {
    expect(readParticleEditorAsset('../package.json')).toBeUndefined();
    expect(readParticleEditorAsset('assets/../../secret')).toBeUndefined();
    const effectBytes = readParticleEditorAsset('effect.html');
    expect(effectBytes).toBeDefined();
    expect(effectBytes?.toString('utf8')).toContain('efx-save-btn');

    const response = new http.ServerResponse(
      new http.IncomingMessage({} as import('node:net').Socket)
    );
    const writeHead = jest.spyOn(response, 'writeHead').mockReturnValue(response);
    const end = jest.spyOn(response, 'end').mockReturnValue(response);
    const handled = await serveParticleEditor(
      new URL('http://127.0.0.1:4317/particle-editor/'),
      response
    );
    expect(handled).toBe(true);
    expect(writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ 'Content-Type': 'text/html; charset=utf-8' })
    );
    expect(end).toHaveBeenCalled();
  });

  test('official-style Cascade v2 .effect with mesh and surfacetexture rewrites paths cleanly across save-as round-trips', () => {
    const effectXml = `<?xml version="1.0" encoding="utf-8"?>
<ParticleSystem version="2">
  <Emitter emitterName="SlashArc">
    <Required material="Slash.material" emitterDuration="1.2" emitterLoops="1" />
    <Spawn><Rate type="Constant" constant="0" /><BurstList><Burst count="1" time="0" /></BurstList></Spawn>
    <TypeDataMesh mesh="Crescent.mdl" />
    <Modules><Module type="Lifetime"><Lifetime type="Constant" constant="0.8" /></Module></Modules>
  </Emitter>
</ParticleSystem>`;
    const matXml = `<material><surfaceshader name="Slash.shader"/><surfacetexture name="gleam" texture="StarBurst.png"/></material>`;
    const shader = `shader_type spatial;\nrender_mode shading_model_particle_unlit, blend_add, depth_draw_never, cull_disabled;\nvoid fragment() { ALBEDO = COLOR.rgb; ALPHA = COLOR.a; }\n`;
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const fakeMdl = Buffer.from('UMDL\x01\x00\x00\x00');

    const lossless = parseCascadeDoc(effectXml);
    const summary = summarizeEmitters(lossless);
    expect(summary).toHaveLength(1);
    expect(summary[0].kind).toBe('mesh');

    const saved = saveEditedParticleEffect(root, {
      mode: 'save-as',
      slug: 'frost-slash-v1',
      entry: 'FrostSlash.effect',
      duration: 1.2,
      files: [
        { path: 'FrostSlash.effect', data: Buffer.from(effectXml).toString('base64') },
        { path: 'Slash.material', data: Buffer.from(matXml).toString('base64') },
        { path: 'Slash.shader', data: Buffer.from(shader).toString('base64') },
        { path: 'StarBurst.png', data: fakePng.toString('base64') },
        { path: 'Crescent.mdl', data: fakeMdl.toString('base64') },
      ],
    });
    const preview = projectParticleBundle(root, saved.path);
    const resaved = saveEditedParticleEffect(root, {
      mode: 'save-as',
      slug: 'frost-slash-v2',
      entry: preview.entry,
      duration: preview.duration,
      files: Array.from(preview.files.entries()).map(([p, buf]) => ({
        path: p,
        data: buf.toString('base64'),
      })),
    });
    expect(resaved.path).toBe('assets/particle/frost-slash-v2/FrostSlash.effect');
    const xml = fs.readFileSync(path.join(root, resaved.path), 'utf8');
    expect(xml).toContain('material="particle/frost-slash-v2/Slash.material"');
    expect(xml).toContain('mesh="particle/frost-slash-v2/Crescent.mdl"');
    expect(xml).not.toContain('frost-slash-v1/');
    const rewrittenMat = fs.readFileSync(
      path.join(root, 'assets/particle/frost-slash-v2/Slash.material'),
      'utf8'
    );
    expect(rewrittenMat).toContain('texture="particle/frost-slash-v2/StarBurst.png"');
  });

  test('API router handles GET /scene and GET /project-effects cleanly', async () => {
    const response = new http.ServerResponse(
      new http.IncomingMessage({} as import('node:net').Socket)
    );
    const json = jest.fn();
    const handled = await handleParticleEditorApi({
      request: new http.IncomingMessage({} as import('node:net').Socket),
      response,
      method: 'GET',
      subpath: 'scene',
      params: new URLSearchParams(),
      scopeKey: 'project:route-test',
      projectRoot: root,
      json,
    });
    expect(handled).toBe(true);
    expect(json).toHaveBeenCalledWith(200, expect.objectContaining({ persisted: false }));
  });

  test('saves edited Cascade .effect in both save-as and overwrite modes safely', () => {
    const xmlV1 =
      '<?xml version="1.0"?><ParticleSystem version="2"><Emitter emitterName="Core"><Required material="Glow.material" emitterDuration="1" /></Emitter></ParticleSystem>';
    const mat = '<material><surfaceshader name="Glow.shader"/></material>';
    const shader = 'shader_type spatial;\nrender_mode blend_add;';

    const saved = saveEditedParticleEffect(root, {
      mode: 'save-as',
      slug: 'arcane-edit',
      entry: 'Arcane.effect',
      duration: 1.5,
      files: [
        { path: 'Arcane.effect', data: Buffer.from(xmlV1).toString('base64') },
        { path: 'Glow.material', data: Buffer.from(mat).toString('base64') },
        { path: 'Glow.shader', data: Buffer.from(shader).toString('base64') },
      ],
    });
    expect(saved).toEqual({
      path: 'assets/particle/arcane-edit/Arcane.effect',
      count: 3,
      mode: 'save-as',
    });
    const written = fs.readFileSync(path.join(root, saved.path), 'utf8');
    expect(written).toContain('particle/arcane-edit/Glow.material');

    const xmlV2 = written.replace('emitterDuration="1"', 'emitterDuration="2.5"');
    const overwritten = saveEditedParticleEffect(root, {
      mode: 'overwrite',
      targetPath: saved.path,
      entry: 'particle/arcane-edit/Arcane.effect',
      files: [
        { path: 'particle/arcane-edit/Arcane.effect', data: Buffer.from(xmlV2).toString('base64') },
      ],
    });
    expect(overwritten).toEqual({
      path: saved.path,
      count: 1,
      mode: 'overwrite',
    });
    expect(fs.readFileSync(path.join(root, saved.path), 'utf8')).toContain('emitterDuration="2.5"');

    expect(() =>
      saveEditedParticleEffect(root, {
        mode: 'save-as',
        slug: 'empty-effect',
        entry: 'Empty.effect',
        files: [
          {
            path: 'Empty.effect',
            data: Buffer.from(
              '<ParticleSystem version="2"><!-- <Emitter emitterName="Ghost" /> --></ParticleSystem>'
            ).toString('base64'),
          },
        ],
      })
    ).toThrow(/至少需要保留 1 个 Emitter/);
  });
});
