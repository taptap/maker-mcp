import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { MakerCanvasFiles } from '../files.js';
import { handleCanvasProjectRoute } from '../../console/canvasRoutes.js';
import { ConsoleProjects } from '../../console/projects.js';
import { startConsoleServer } from '../../console/server.js';
import { emptyDocument } from '../model.js';
import {
  createCanvasTemplateModel,
  templateCoverAnimation,
  templateCoverSource,
} from '../templates.js';
import { isCanvasNodeStale, snapshotCanvasSource } from '../dependencies.js';
import { canvasNeedsProcessing } from '../templateWorkflow.js';

const OFFICIAL_CARD_PRESETS = [
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000037',
    name: '全息炫卡',
    expectedNodes: 6,
    expectedSlots: 3,
    minFrames: 12,
    staleCheck: true,
    expectVideo: false,
  },
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000038',
    name: '卡牌动画入场',
    expectedNodes: 6,
    expectedSlots: 3,
    minFrames: 36,
    staleCheck: true,
    expectVideo: true,
  },
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000039',
    name: '卡牌扇形轮转 UI 动效',
    expectedNodes: 6,
    expectedSlots: 1,
    minFrames: 80,
    staleCheck: false,
    expectVideo: false,
  },
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000040',
    name: '卡牌双形态觉醒',
    expectedNodes: 5,
    expectedSlots: 3,
    minFrames: 12,
    staleCheck: true,
    expectVideo: false,
  },
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000041',
    name: '飞舞扑克与卡牌粒子',
    expectedNodes: 6,
    expectedSlots: 1,
    minFrames: 48,
    staleCheck: false,
    expectVideo: false,
  },
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000042',
    name: '五档品质框',
    expectedNodes: 4,
    expectedSlots: 1,
    minFrames: 12,
    staleCheck: true,
    expectVideo: false,
  },
  {
    id: '7e1cb6ad-732f-4dc3-a951-000000000043',
    name: '金属质感炫卡',
    expectedNodes: 6,
    expectedSlots: 3,
    minFrames: 20,
    staleCheck: true,
    expectVideo: false,
  },
] as const;

const STUDIO_JOURNAL_ID = '7e1cb6ad-732f-4dc3-a951-000000000036';

describe('official Card FX builtin canvas presets (category: 卡牌)', () => {
  let projectRoot: string;
  let files: MakerCanvasFiles;
  const model = createCanvasTemplateModel();

  beforeEach(() => {
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-foil-official-'));
    files = new MakerCanvasFiles(projectRoot);
  });

  afterEach(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
  });

  test('exposes Card FX Studio journal (036) with 5 chapters and playable animations', async () => {
    const page = await files.listTemplatePage();
    const summary = page.presets.find((item) => item.id === STUDIO_JOURNAL_ID);
    expect(summary).toBeDefined();
    expect(summary?.name).toBe('卡牌专场：全息与金属炫卡展示手记');
    expect(summary?.category).toBe('卡牌');
    expect(summary?.hasChapterPreview).toBe(true);
    expect(summary?.isNew).toBe(true);

    const canvas = await files.create('卡牌专场测试');
    const prepared = await files.prepareTemplate(STUDIO_JOURNAL_ID, canvas.id);
    expect(prepared.previewChapters).toEqual([
      '全息炫卡',
      '卡牌动画入场',
      '轮转与飞牌动效',
      '双形态觉醒',
      '品质框与金属炫卡',
    ]);
    const notes = prepared.nodes.filter((n) => n.type === 'note');
    expect(notes).toHaveLength(5);

    const cover = await files.readTemplateCover(STUDIO_JOURNAL_ID, prepared.revision, 0);
    expect(cover.type).toBe('image/png');
    expect(cover.bytes.length).toBeGreaterThan(100_000);

    const instance = model.instantiate(prepared, { x: 0, y: 0 });
    expect(instance.nodes.filter((n) => n.templatePending)).toHaveLength(0);
    await files.save(
      canvas.id,
      { ...canvas, nodes: instance.nodes, edges: instance.edges },
      canvas.revision
    );
  });

  test('exposes all 7 official Card FX templates in 卡牌 category with HD covers and executable workflows', async () => {
    const page = await files.listTemplatePage();
    const cardPresets = page.presets.filter((item) => item.category === '卡牌');
    expect(cardPresets).toHaveLength(8);

    for (const spec of OFFICIAL_CARD_PRESETS) {
      const summary = page.presets.find((item) => item.id === spec.id);
      expect(summary).toBeDefined();
      expect(summary?.builtin).toBe(true);
      expect(summary?.name).toBe(spec.name);
      expect(summary?.category).toBe('卡牌');
      expect(summary?.platforms).toEqual(['local']);
      expect(summary?.cliOnly).toBeUndefined();
      expect(summary?.skills).toEqual(['maker-3d-foil-card-workflow']);
      expect(summary?.coverPreviews).toHaveLength(spec.expectedSlots);

      const canvas = await files.create(`测试 ${spec.name}`);
      const prepared = await files.prepareTemplate(spec.id, canvas.id);
      expect(prepared.nodes).toHaveLength(spec.expectedNodes);
      expect(prepared.coverPreviews).toHaveLength(spec.expectedSlots);

      if (spec.expectVideo) {
        const vidNode = prepared.nodes.find((n) => n.type === 'video-source');
        expect(vidNode?.assetPath).toMatch(/^maker-demo\/[a-f0-9]{64}\.mp4$/);
        expect(
          prepared.edges.some((e) => e.kind === 'image-to-video' && e.to === vidNode?.id)
        ).toBe(true);
        const seqNode = prepared.nodes.find((n) => n.type === 'sequence');
        expect(seqNode?.sourceVideoId).toBe(vidNode?.id);
        expect(seqNode?.frameSetInfo?.frameCount).toBeGreaterThanOrEqual(16);
        expect(
          prepared.edges.some(
            (e) => e.kind === 'sequence-source' && e.from === vidNode?.id && e.to === seqNode?.id
          )
        ).toBe(true);
        expect(
          prepared.edges.some((e) => e.kind === 'sequence-animation' && e.from === seqNode?.id)
        ).toBe(true);
      }

      for (let slot = 0; slot < spec.expectedSlots; slot++) {
        expect(templateCoverSource(prepared, slot)).toMatch(/^maker-demo\//);
        const anim = templateCoverAnimation(prepared, false, slot);
        expect(anim?.frames.length).toBeGreaterThanOrEqual(spec.minFrames);
        const cover = await files.readTemplateCover(spec.id, prepared.revision, slot);
        expect(cover.source).toBe(true);
        expect(cover.type).toBe('image/png');
        expect(cover.bytes.length).toBeGreaterThan(50_000);
        expect(cover.animation?.frames.length).toBeGreaterThanOrEqual(spec.minFrames);
      }

      const instance = model.instantiate(prepared, { x: 0, y: 0 });
      expect(instance.section.templateSkills).toEqual(['maker-3d-foil-card-workflow']);
      expect(instance.section.templateCliOnly).toBeUndefined();
      expect(instance.section.templatePlatforms).toEqual(['local']);
      if (spec.staleCheck) {
        expect(instance.nodes.filter((n) => n.templatePending).length).toBeGreaterThan(0);
      }

      const saved = await files.save(
        canvas.id,
        {
          ...canvas,
          nodes: instance.nodes,
          edges: instance.edges,
        },
        canvas.revision
      );
      expect(saved.nodes).toHaveLength(spec.expectedNodes + 1);

      if (spec.staleCheck) {
        const doc = { ...emptyDocument(), nodes: instance.nodes, edges: instance.edges };
        const firstInput = doc.nodes.find((n) => n.type === 'image' && n.title.startsWith('①'))!;
        const variantEdge = doc.edges.find(
          (e) => e.from === firstInput.id && e.kind === 'image-variant'
        )!;
        const downstream = doc.nodes.find((n) => n.id === variantEdge.to)!;
        expect(canvasNeedsProcessing(doc, downstream)).toBe(true);
        delete downstream.templatePending;
        downstream.sourceSnapshot = snapshotCanvasSource(firstInput);
        expect(isCanvasNodeStale(downstream, firstInput)).toBe(false);
        firstInput.assetPath =
          '.maker/canvases/images/canvas-00000000-0000-4000-8000-000000000099.png';
        delete firstInput.assetVersion;
        expect(isCanvasNodeStale(downstream, firstInput)).toBe(true);
      }
    }
  });

  test('canvas-foil-preview enforces response-level sandbox CSP, uppercase script hashing, and RFC 9110 Range bytes', async () => {
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-foil-route-'));
    try {
      const webDir = path.join(projectDir, 'assets', 'FoilCard', 'test_card', 'web');
      const texDir = path.join(projectDir, 'assets', 'FoilCard', 'test_card', 'textures');
      fs.mkdirSync(webDir, { recursive: true });
      fs.mkdirSync(texDir, { recursive: true });

      const scriptBody = 'window.__ready = true;';
      const html = `<!doctype html><html><body><SCRIPT>${scriptBody}</SCRIPT></body></html>`;
      fs.writeFileSync(path.join(webDir, 'index.html'), html, 'utf8');
      const mp4Payload = Buffer.from('0123456789ABCDEF');
      fs.writeFileSync(path.join(texDir, 'ult_video.mp4'), mp4Payload);

      const invoke = async (suffix: string, headers: Record<string, string> = {}) => {
        const chunks: Buffer[] = [];
        let status = 0;
        const outHeaders: Record<string, string> = {};
        const res = new Writable({
          write(chunk, _enc, cb) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            cb();
          },
        }) as unknown as http.ServerResponse;
        res.setHeader = (name: string, value: string | number | readonly string[]) => {
          outHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
          return res;
        };
        res.writeHead = (code: number, hdrs?: http.OutgoingHttpHeaders) => {
          status = code;
          if (hdrs) {
            for (const [k, v] of Object.entries(hdrs)) {
              if (v !== undefined)
                outHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
            }
          }
          return res;
        };
        const req = {
          method: 'GET',
          headers: { host: '127.0.0.1:56994', ...headers },
        } as unknown as http.IncomingMessage;
        const handled = await handleCanvasProjectRoute({
          key: 'proj_key_1',
          registry: {
            resolve: () => ({ key: 'proj_key_1', path: projectDir }),
          } as unknown as Parameters<typeof handleCanvasProjectRoute>[0]['registry'],
          suffix,
          method: 'GET',
          searchParams: new URLSearchParams(),
          request: req,
          response: res,
        });
        expect(handled).toBe(true);
        return { status, headers: outHeaders, body: Buffer.concat(chunks) };
      };

      // Initial un-tokenized HTML load mints a session token and 302-redirects to tokenized prefix
      const redirectRes = await invoke('canvas-foil-preview/test_card/web/index.html');
      expect(redirectRes.status).toBe(302);
      const locMatch =
        /^\/api\/projects\/proj_key_1\/canvas-foil-preview-s\/([a-f0-9]{32})\/test_card\/web\/index\.html$/.exec(
          redirectRes.headers.location || ''
        );
      expect(locMatch).not.toBeNull();
      const sessionToken = locMatch![1];

      const htmlRes = await invoke(
        `canvas-foil-preview-s/${sessionToken}/test_card/web/index.html`
      );
      expect(htmlRes.status).toBe(200);
      const expectedHash = `'sha256-${createHash('sha256').update(scriptBody).digest('base64')}'`;
      expect(htmlRes.headers['content-security-policy']).toContain('sandbox allow-scripts');
      expect(htmlRes.headers['content-security-policy']).toContain("connect-src 'none'");
      expect(htmlRes.headers['content-security-policy']).toContain(`script-src ${expectedHash}`);
      expect(htmlRes.headers['content-security-policy']).toContain(
        `http://127.0.0.1:56994/api/projects/proj_key_1/canvas-foil-preview-s/${sessionToken}/`
      );
      // Nested child views (index.html / entrance.html) omit frame-ancestors so opaque-origin
      // gallery_ui.html can embed them, while gallery_ui.html itself retains frame-ancestors 'self'.
      expect(htmlRes.headers['content-security-policy']).not.toContain('frame-ancestors');

      fs.writeFileSync(path.join(webDir, 'gallery_ui.html'), html, 'utf8');
      const galleryRes = await invoke(
        `canvas-foil-preview-s/${sessionToken}/test_card/web/gallery_ui.html`
      );
      expect(galleryRes.status).toBe(200);
      expect(galleryRes.headers['content-security-policy']).toContain('sandbox allow-scripts');
      expect(galleryRes.headers['content-security-policy']).toContain("frame-ancestors 'self'");

      // bytes=0-0 must return exactly 1 byte, not the entire file
      const r0 = await invoke(
        `canvas-foil-preview-s/${sessionToken}/test_card/textures/ult_video.mp4`,
        {
          range: 'bytes=0-0',
          origin: 'null',
        }
      );
      expect(r0.status).toBe(206);
      expect(r0.headers['content-range']).toBe('bytes 0-0/16');
      expect(r0.body.toString('utf8')).toBe('0');
      expect(r0.headers['access-control-allow-origin']).toBe('null');

      // Suffix range bytes=-5 must return the last 5 bytes
      const rSuffix = await invoke(
        `canvas-foil-preview-s/${sessionToken}/test_card/textures/ult_video.mp4`,
        {
          range: 'bytes=-5',
        }
      );
      expect(rSuffix.status).toBe(206);
      expect(rSuffix.headers['content-range']).toBe('bytes 11-15/16');
      expect(rSuffix.body.toString('utf8')).toBe('BCDEF');

      // Invalid / out-of-range returns 416
      const rBad = await invoke(
        `canvas-foil-preview-s/${sessionToken}/test_card/textures/ult_video.mp4`,
        {
          range: 'bytes=99-120',
        }
      );
      expect(rBad.status).toBe(416);
      expect(rBad.headers['content-range']).toBe('bytes */16');
    } finally {
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  });

  test('compile_luatween_cards runs standalone from arbitrary cwd, flattened WorkBuddy layout, and matches pure-js fallback', () => {
    const repoRoot = process.cwd();
    const skillDir = path.join(repoRoot, 'skills', 'maker-3d-foil-card-workflow');
    const compiler = path.join(skillDir, 'scripts', 'compile_luatween_cards.mjs');
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-luatween-'));
    try {
      const outFengari = path.join(tmpBase, 'out-fengari');
      const outPureJs = path.join(tmpBase, 'out-pure-js');
      // Run from tmpBase (NOT repoRoot) to verify zero cwd dependency
      execFileSync(process.execPath, [compiler, '--out-dir', outFengari, '--count', '5'], {
        cwd: tmpBase,
        encoding: 'utf8',
      });
      execFileSync(
        process.execPath,
        [compiler, '--out-dir', outPureJs, '--count', '5', '--pure-js'],
        { cwd: tmpBase, encoding: 'utf8' }
      );

      const a = JSON.parse(fs.readFileSync(path.join(outFengari, 'luatween_tracks.json'), 'utf8'));
      const b = JSON.parse(fs.readFileSync(path.join(outPureJs, 'luatween_tracks.json'), 'utf8'));
      expect(Object.keys(a.clips).sort()).toEqual(Object.keys(b.clips).sort());
      for (const clipName of Object.keys(a.clips)) {
        expect(a.clips[clipName].frames.length).toBe(b.clips[clipName].frames.length);
        const lastIdx = a.clips[clipName].frames.length - 1;
        for (const idx of [0, Math.floor(lastIdx / 2), lastIdx]) {
          const sA = a.clips[clipName].frames[idx].state.card_0;
          const sB = b.clips[clipName].frames[idx].state.card_0;
          for (const prop of ['dx', 'dy', 'scale', 'rotation', 'opacity', 'scaleX']) {
            expect(Math.abs(sA[prop] - sB[prop])).toBeLessThan(1e-4);
          }
        }
      }

      // Verify flattened WorkBuddy layout (all scripts + Lua + web templates in one flat root dir)
      const flatSkill = path.join(tmpBase, 'flat-skill');
      fs.mkdirSync(flatSkill, { recursive: true });
      for (const rel of [
        'scripts/compile_luatween_cards.mjs',
        'scripts/build_card_gallery.py',
        'assets/urhox/LuaTween.lua',
        'assets/urhox/Motion.lua',
        'assets/urhox/CardMotionRecipes.lua',
        'assets/web/gallery_ui.html.tmpl',
        'assets/web/flying_cards_fx.html.tmpl',
      ]) {
        fs.copyFileSync(path.join(skillDir, rel), path.join(flatSkill, path.basename(rel)));
      }
      const outFlat = path.join(tmpBase, 'out-flat');
      execFileSync(
        process.execPath,
        [
          path.join(flatSkill, 'compile_luatween_cards.mjs'),
          '--out-dir',
          outFlat,
          '--count',
          '3',
          '--pure-js',
        ],
        { cwd: tmpBase, encoding: 'utf8' }
      );
      expect(fs.existsSync(path.join(outFlat, 'luatween_tracks.json'))).toBe(true);
      expect(fs.existsSync(path.join(outFlat, 'urhox', 'scripts', 'LuaTween.lua'))).toBe(true);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  test('console server allows opaque-origin read-only foil textures and gallery child iframes while blocking writes and foreign origins', async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-foil-server-'));
    const projectDir = path.join(tmpBase, 'project');
    const webDir = path.join(projectDir, 'assets', 'FoilCard', 'test_card', 'web');
    const texDir = path.join(projectDir, 'assets', 'FoilCard', 'test_card', 'textures');
    fs.mkdirSync(path.join(projectDir, '.maker-mcp'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, '.project'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, '.maker-mcp', 'config.json'),
      JSON.stringify({ project_id: 'test-foil-proj' })
    );
    fs.writeFileSync(
      path.join(projectDir, '.project', 'project.json'),
      JSON.stringify({ taptap_publish: { title: 'test-foil-proj' } })
    );
    fs.mkdirSync(webDir, { recursive: true });
    fs.mkdirSync(texDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, 'index.html'),
      '<!doctype html><html><body><script>window.__ready=true;</script></body></html>'
    );
    fs.writeFileSync(
      path.join(texDir, 'print.png'),
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    );

    const registry = new ConsoleProjects(path.join(tmpBase, 'registry.json'));
    const registered = registry.add(projectDir);
    const server = await startConsoleServer({
      registry,
      execute: async () => ({
        ok: true,
        action: 'status',
        summary: 'ok',
        stdout: '',
        stderr: '',
        durationMs: 1,
      }),
      html: '<!doctype html><html><body>console</body></html>',
      version: '0.0.0-test',
    });

    try {
      const base = `${server.origin}/api/projects/${registered.key}`;

      // External site cannot mint a preview session via cross-site navigation or read raw textures
      const crossSiteMint = await fetch(`${base}/canvas-foil-preview/test_card/web/index.html`, {
        redirect: 'manual',
        headers: { 'sec-fetch-site': 'cross-site' },
      });
      expect(crossSiteMint.status).toBe(403);

      const untokenizedTex = await fetch(
        `${base}/canvas-foil-preview/test_card/textures/print.png`,
        {
          headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
        }
      );
      expect(untokenizedTex.status).toBe(403);

      const forgedTokenTex = await fetch(
        `${base}/canvas-foil-preview-s/${'a'.repeat(32)}/test_card/textures/print.png`,
        {
          headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
        }
      );
      expect(forgedTokenTex.status).toBe(403);

      // Same-origin console load mints a valid short-lived preview session token via 302
      const mintRes = await fetch(`${base}/canvas-foil-preview/test_card/web/index.html?embed=1`, {
        redirect: 'manual',
        headers: { 'sec-fetch-site': 'same-origin' },
      });
      expect(mintRes.status).toBe(302);
      const location = mintRes.headers.get('location') || '';
      const tokenMatch =
        /\/canvas-foil-preview-s\/([a-f0-9]{32})\/test_card\/web\/index\.html\?embed=1$/.exec(
          location
        );
      expect(tokenMatch).not.toBeNull();
      const token = tokenMatch![1];

      // Opaque-origin sandboxed preview texture read WITH valid session token succeeds
      const texRes = await fetch(
        `${base}/canvas-foil-preview-s/${token}/test_card/textures/print.png`,
        {
          headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
        }
      );
      expect(texRes.status).toBe(200);
      expect(texRes.headers.get('access-control-allow-origin')).toBe('null');
      expect(texRes.headers.get('vary')).toBe('Origin');

      // Gallery-nested child iframe navigation WITH valid session token succeeds
      const childRes = await fetch(
        `${base}/canvas-foil-preview-s/${token}/test_card/web/index.html`,
        {
          headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' },
        }
      );
      expect(childRes.status).toBe(200);
      expect(childRes.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
      expect(childRes.headers.get('content-security-policy')).not.toContain('frame-ancestors');

      // Foreign web origin is still rejected with 403 even with a valid session token
      const foreignRes = await fetch(
        `${base}/canvas-foil-preview-s/${token}/test_card/textures/print.png`,
        {
          headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
        }
      );
      expect(foreignRes.status).toBe(403);

      // Opaque-origin write attempt against console API is still rejected with 403
      const deleteRes = await fetch(`${base}/assets/delete`, {
        method: 'POST',
        headers: {
          origin: 'null',
          'sec-fetch-site': 'cross-site',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: 'assets/FoilCard/test_card/textures/print.png' }),
      });
      expect(deleteRes.status).toBe(403);

      // Keepalive rejects opaque/foreign origins with 403
      const crossKeepalive = await fetch(`${base}/canvas-foil-preview/keepalive`, {
        method: 'POST',
        headers: { origin: 'null', 'sec-fetch-site': 'cross-site' },
      });
      expect(crossKeepalive.status).toBe(403);

      // Same-origin keepalive extends active session lifetime past the original 30-minute window
      let fakeNow = Date.now();
      const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => fakeNow);
      try {
        fakeNow += 20 * 60 * 1000;
        const keepaliveRes = await fetch(`${base}/canvas-foil-preview/keepalive`, {
          method: 'POST',
          headers: { origin: server.origin, 'sec-fetch-site': 'same-origin' },
        });
        expect(keepaliveRes.status).toBe(200);
        const keepaliveJson = (await keepaliveRes.json()) as { ok: boolean; renewed: number };
        expect(keepaliveJson.ok).toBe(true);
        expect(keepaliveJson.renewed).toBeGreaterThanOrEqual(1);

        // At +40m from initial mint (only +20m after keepalive), the session token still works
        fakeNow += 20 * 60 * 1000;
        const stillValidRes = await fetch(
          `${base}/canvas-foil-preview-s/${token}/test_card/web/index.html`,
          {
            headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' },
          }
        );
        expect(stillValidRes.status).toBe(200);

        // After >30m of complete inactivity, token expires and keepalive reports renewed: 0
        fakeNow += 31 * 60 * 1000;
        const expiredChildRes = await fetch(
          `${base}/canvas-foil-preview-s/${token}/test_card/web/index.html`,
          {
            headers: { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' },
          }
        );
        expect(expiredChildRes.status).toBe(403);
        const expiredKeepalive = await fetch(`${base}/canvas-foil-preview/keepalive`, {
          method: 'POST',
          headers: { origin: server.origin, 'sec-fetch-site': 'same-origin' },
        });
        expect(expiredKeepalive.status).toBe(200);
        const expiredJson = (await expiredKeepalive.json()) as { ok: boolean; renewed: number };
        expect(expiredJson.renewed).toBe(0);
      } finally {
        nowSpy.mockRestore();
      }
    } finally {
      await server.close();
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
