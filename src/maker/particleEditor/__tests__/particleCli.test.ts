import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error pngjs does not ship declarations.
import pngjs from 'pngjs';
import { executeParticleCli, premultiplyPngAlpha, type ParticleInspectResult } from '../cli.js';
import { parseCascadeDoc, summarizeEmitters } from '../cascadeXml.js';
import { saveEditedParticleEffect } from '../store.js';

const PNG = pngjs.PNG as {
  new (opts: { width: number; height: number }): { width: number; height: number; data: Buffer };
  sync: {
    read(bytes: Buffer): { width: number; height: number; data: Buffer };
    write(image: { width: number; height: number; data: Buffer }): Buffer;
  };
};

function makePngBuffer(
  width: number,
  height: number,
  rgba: [number, number, number, number]
): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgba[0];
    png.data[i + 1] = rgba[1];
    png.data[i + 2] = rgba[2];
    png.data[i + 3] = rgba[3];
  }
  return PNG.sync.write(png);
}

function createSampleProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-particle-cli-test-'));
  const fxDir = path.join(root, 'assets', 'particle', 'demo-fx');
  const otherDir = path.join(root, 'assets', 'particle', 'extra-fx');
  const sharedDir = path.join(root, 'assets', 'shared');
  fs.mkdirSync(fxDir, { recursive: true });
  fs.mkdirSync(otherDir, { recursive: true });
  fs.mkdirSync(sharedDir, { recursive: true });

  const effectXml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="RuneBase">
    <Required material="particle/demo-fx/Rune.material" useLocalSpace="true" emitterDuration="2.0" emitterLoops="0" screenAlignment="Square"/>
    <Spawn>
      <Rate type="Constant" constant="10"/>
    </Spawn>
    <Modules>
      <Module type="Lifetime">
        <Lifetime type="Constant" constant="1.5"/>
      </Module>
      <Module type="Size">
        <StartSize type="Constant" constant="1 1 1"/>
      </Module>
      <Module type="Velocity">
        <StartVelocity type="Constant" constant="0 2 0"/>
      </Module>
      <Module type="ColorOverLife">
        <ColorOverLife type="ConstantCurve">
          <Point inVal="0" outVal="0.2 0.4 1.0"/>
        </ColorOverLife>
      </Module>
    </Modules>
  </Emitter>
  <Emitter emitterName="StarSpark">
    <Required material="particle/demo-fx/Star.material" useLocalSpace="true" emitterDuration="1.5" emitterLoops="0" screenAlignment="Square"/>
    <Spawn>
      <Rate type="Constant" constant="20"/>
    </Spawn>
    <Lifetime type="Constant" constant="1.0"/>
    <InitialSize type="Constant" constant="0.5 0.5 0.5"/>
  </Emitter>
  <Emitter emitterName="StarTrail">
    <Required material="particle/demo-fx/Star.material" useLocalSpace="true" emitterDuration="1.5" emitterLoops="0" screenAlignment="Square"/>
    <Spawn>
      <Rate type="Constant" constant="12"/>
    </Spawn>
    <Lifetime type="Constant" constant="0.8"/>
    <InitialSize type="Constant" constant="0.3 0.3 0.3"/>
  </Emitter>
</ParticleSystem>
`;
  fs.writeFileSync(path.join(fxDir, 'Demo.effect'), effectXml, 'utf8');
  fs.writeFileSync(
    path.join(fxDir, 'Rune.material'),
    `<material>\n  <surfaceshader name="particle/demo-fx/Rune.shader"/>\n  <surfacetexture name="glyph" texture="particle/demo-fx/RuneRing.png"/>\n</material>\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(fxDir, 'Star.material'),
    `<material>\n  <surfaceshader name="particle/demo-fx/Star.shader"/>\n  <surfacetexture name="star" texture="particle/demo-fx/StarBurst.png"/>\n</material>\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(fxDir, 'Rune.shader'),
    `shader_type spatial;\nrender_mode shading_model_particle_unlit, blend_add, depth_draw_never;\nvoid fragment() {\n  ALBEDO = vec3(0.3, 0.5, 1.0) * COLOR.rgb;\n  ALPHA = COLOR.a;\n}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(fxDir, 'Star.shader'),
    `shader_type spatial;\nrender_mode shading_model_particle_unlit, blend_add, depth_draw_never;\nvoid fragment() {\n  ALBEDO = vec3(0.4, 0.7, 1.0) * COLOR.rgb;\n  ALPHA = COLOR.a;\n}\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(fxDir, 'RuneRing.png'), makePngBuffer(4, 4, [255, 255, 255, 255]));
  fs.writeFileSync(path.join(fxDir, 'StarBurst.png'), makePngBuffer(4, 4, [255, 255, 255, 255]));

  // Secondary effect for merge testing
  const extraXml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="ExtraHalo">
    <Required material="particle/extra-fx/Halo.material" useLocalSpace="true" emitterDuration="1.0" emitterLoops="0"/>
    <Spawn><Rate type="Constant" constant="5"/></Spawn>
  </Emitter>
</ParticleSystem>
`;
  fs.writeFileSync(path.join(otherDir, 'Extra.effect'), extraXml, 'utf8');
  fs.writeFileSync(
    path.join(otherDir, 'Halo.material'),
    `<material>\n  <surfaceshader name="particle/extra-fx/Halo.shader"/>\n  <surfacetexture name="halo" texture="particle/extra-fx/Halo.png"/>\n</material>\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(otherDir, 'Halo.shader'),
    `shader_type spatial;\nrender_mode shading_model_particle_unlit, blend_mix;\nvoid fragment() { ALBEDO = COLOR.rgb; ALPHA = COLOR.a; }\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(otherDir, 'Halo.png'), makePngBuffer(4, 4, [200, 200, 200, 255]));

  // Shared texture test effect
  const sharedFxDir = path.join(root, 'assets', 'particle', 'shared-ref-fx');
  fs.mkdirSync(sharedFxDir, { recursive: true });
  fs.writeFileSync(
    path.join(sharedDir, 'CommonStar.png'),
    makePngBuffer(4, 4, [255, 255, 255, 255])
  );
  fs.writeFileSync(
    path.join(sharedFxDir, 'Shared.effect'),
    `<?xml version="1.0"?>\n<ParticleSystem version="2">\n  <Emitter emitterName="SharedLayer">\n    <Required material="particle/shared-ref-fx/S.material" emitterDuration="1.0"/>\n  </Emitter>\n</ParticleSystem>\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(sharedFxDir, 'S.material'),
    `<material>\n  <surfacetexture name="tex" texture="shared/CommonStar.png"/>\n</material>\n`,
    'utf8'
  );

  return root;
}

describe('taptap-maker particle CLI', () => {
  let root: string;

  beforeEach(() => {
    root = createSampleProject();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('list and inspect return layers, shaders, and texture reference counts', async () => {
    const listed = await executeParticleCli('list', { target_dir: root });
    expect(listed.ok).toBe(true);
    expect(listed.effects).toEqual(
      expect.arrayContaining([
        'assets/particle/demo-fx/Demo.effect',
        'assets/particle/extra-fx/Extra.effect',
      ])
    );

    const inspected = (await executeParticleCli('inspect', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
    })) as unknown as ParticleInspectResult;
    expect(inspected.layers).toHaveLength(3);
    expect(inspected.layers[0].name).toBe('RuneBase');
    expect(inspected.layers[0].blendMode).toBe('blend_add');
    const starSlot = inspected.textureSlots.find((s) => s.path.endsWith('StarBurst.png'));
    expect(starSlot?.usedByLayers.map((u) => u.name)).toEqual(['StarSpark', 'StarTrail']);
  });

  test('tint saves to new slug and protects shared shader on partial layer selection', async () => {
    const res = await executeParticleCli('tint', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      color: '#ff6a00',
      strength: '0.9',
      layers: 'RuneBase,StarSpark',
      out_slug: 'demo-tinted',
    });
    expect(res.ok).toBe(true);
    expect(res.tintedShaders).toEqual(['particle/demo-fx/Rune.shader']);
    expect(res.skippedSharedShaders).toEqual(['particle/demo-fx/Star.shader']);

    const saved = res.saved as { path: string };
    expect(saved.path).toBe('assets/particle/demo-tinted/Demo.effect');
    const newRuneShader = fs.readFileSync(
      path.join(root, 'assets/particle/demo-tinted/Rune.shader'),
      'utf8'
    );
    expect(newRuneShader).toContain('__maker_tint__');
    const newStarShader = fs.readFileSync(
      path.join(root, 'assets/particle/demo-tinted/Star.shader'),
      'utf8'
    );
    expect(newStarShader).not.toContain('__maker_tint__');
  });

  test('scale scales size, duration, and velocity for targeted layers', async () => {
    const res = await executeParticleCli('scale', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      size: '2',
      duration: '1.5',
      velocity: '0.5',
      layers: '0',
      out_slug: 'demo-scaled',
    });
    const xml = fs.readFileSync(path.join(root, (res.saved as { path: string }).path), 'utf8');
    const layers = summarizeEmitters(parseCascadeDoc(xml));
    expect(layers[0].duration).toBeCloseTo(3.0, 4);
    expect(layers[0].startSize?.[0]).toBeCloseTo(2.0, 4);
    expect(layers[0].velocity?.[1]).toBeCloseTo(1.0, 4);
    expect(layers[1].duration).toBeCloseTo(1.5, 4);
  });

  test('swap-texture premultiplies transparent PNG pixels by default and validates format', async () => {
    const inputPng = path.join(root, 'transparent_star.png');
    // Straight alpha pixel: white RGB with alpha=0 should become RGB=(0,0,0) after premultiply
    fs.writeFileSync(inputPng, makePngBuffer(4, 4, [255, 255, 255, 0]));

    const res = await executeParticleCli('swap-texture', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      slot: 'StarBurst.png',
      file: inputPng,
      out_slug: 'demo-reskinned',
    });
    expect(res.premultipliedAlpha).toBe(true);

    const outPng = PNG.sync.read(
      fs.readFileSync(path.join(root, 'assets/particle/demo-reskinned/StarBurst.png'))
    );
    expect(outPng.data[0]).toBe(0);
    expect(outPng.data[1]).toBe(0);
    expect(outPng.data[2]).toBe(0);
    expect(outPng.data[3]).toBe(0);

    // Format mismatch must be rejected
    const fakeJpg = path.join(root, 'other.jpg');
    fs.writeFileSync(fakeJpg, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    await expect(
      executeParticleCli('swap-texture', {
        target_dir: root,
        effect: 'assets/particle/demo-fx/Demo.effect',
        slot: 'StarBurst.png',
        file: fakeJpg,
        out_slug: 'demo-bad-ext',
      })
    ).rejects.toThrow(/图片格式不匹配/);
  });

  test('premultiplyPngAlpha preserves opaque PNG bytes untouched', () => {
    const opaque = makePngBuffer(2, 2, [120, 200, 240, 255]);
    const res = premultiplyPngAlpha(opaque);
    expect(res.premultiplied).toBe(false);
    expect(res.buffer).toBe(opaque);
  });

  test('blend blocks shared shader mutation via --layer unless --shader or --force is given', async () => {
    await expect(
      executeParticleCli('blend', {
        target_dir: root,
        effect: 'assets/particle/demo-fx/Demo.effect',
        layer: 'StarSpark',
        mode: 'mix',
        out_slug: 'demo-blend-blocked',
      })
    ).rejects.toThrow(/共用 Shader/);

    const ok = await executeParticleCli('blend', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      shader: 'Star.shader',
      mode: 'mix',
      out_slug: 'demo-blend-ok',
    });
    expect(ok.mode).toBe('blend_mix');
    const shaderText = fs.readFileSync(
      path.join(root, 'assets/particle/demo-blend-ok/Star.shader'),
      'utf8'
    );
    expect(shaderText).toContain('blend_mix');
  });

  test('layer supports rename, duplicate, reorder, disable, delete, and blocks deleting last layer', async () => {
    const dup = await executeParticleCli('layer', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      op: 'duplicate',
      layer: 'RuneBase',
      out_slug: 'demo-dup',
    });
    expect(dup.duplicatedIndex).toBe(1);
    const dupXml = fs.readFileSync(path.join(root, (dup.saved as { path: string }).path), 'utf8');
    expect(summarizeEmitters(parseCascadeDoc(dupXml))).toHaveLength(4);

    const reordered = await executeParticleCli('layer', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      op: 'reorder',
      layer: '2',
      to: '0',
      out_slug: 'demo-reordered',
    });
    const reorderedXml = fs.readFileSync(
      path.join(root, (reordered.saved as { path: string }).path),
      'utf8'
    );
    expect(summarizeEmitters(parseCascadeDoc(reorderedXml))[0].name).toBe('StarTrail');

    // Extra.effect only has 1 emitter -> delete must fail
    await expect(
      executeParticleCli('layer', {
        target_dir: root,
        effect: 'assets/particle/extra-fx/Extra.effect',
        op: 'delete',
        layer: '0',
        out_slug: 'extra-empty',
      })
    ).rejects.toThrow(/至少需要保留 1 个/);
  });

  test('merge appends emitters and prefixed dependency files from another effect', async () => {
    const res = await executeParticleCli('merge', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      from: 'assets/particle/extra-fx/Extra.effect',
      prefix: 'halo',
      out_slug: 'demo-merged',
    });
    expect(res.addedEmitterCount).toBe(1);
    expect(res.totalLayers).toBe(4);
    const mergedXml = fs.readFileSync(
      path.join(root, (res.saved as { path: string }).path),
      'utf8'
    );
    const names = summarizeEmitters(parseCascadeDoc(mergedXml)).map((e) => e.name);
    expect(names).toHaveLength(4);
    expect(names[3]).toContain('ExtraHalo');
  });

  test('--in-place refuses modifying shared files outside the effect directory unless --force is set', async () => {
    const inputPng = path.join(root, 'new_common.png');
    fs.writeFileSync(inputPng, makePngBuffer(4, 4, [10, 20, 30, 255]));

    await expect(
      executeParticleCli('swap-texture', {
        target_dir: root,
        effect: 'assets/particle/shared-ref-fx/Shared.effect',
        slot: 'CommonStar.png',
        file: inputPng,
        in_place: true,
      })
    ).rejects.toThrow(/波及粒子目录之外的共享文件/);

    const forced = await executeParticleCli('swap-texture', {
      target_dir: root,
      effect: 'assets/particle/shared-ref-fx/Shared.effect',
      slot: 'CommonStar.png',
      file: inputPng,
      in_place: true,
      force: true,
    });
    expect((forced.saved as { count: number }).count).toBe(1);
  });

  test('store overwrite rejects mismatched entry and targetPath', () => {
    const xml = fs.readFileSync(path.join(root, 'assets/particle/demo-fx/Demo.effect'));
    expect(() =>
      saveEditedParticleEffect(root, {
        mode: 'overwrite',
        targetPath: 'assets/particle/demo-fx/Demo.effect',
        entry: 'particle/extra-fx/Extra.effect',
        files: [{ path: 'particle/extra-fx/Extra.effect', data: xml.toString('base64') }],
      })
    ).toThrow(/不一致/);
  });

  test('layer rename --in-place does not rewrite untouched shared external material', async () => {
    const sharedDir = path.join(root, 'assets', 'shared');
    const sharedMatPath = path.join(sharedDir, 'M.material');
    const origMat = `<material>\n  <surfaceshader name="S.shader"/>\n</material>\n`;
    fs.writeFileSync(sharedMatPath, origMat, 'utf8');
    fs.writeFileSync(
      path.join(sharedDir, 'S.shader'),
      `shader_type spatial;\nrender_mode blend_add;\nvoid fragment() { ALBEDO = COLOR.rgb; ALPHA = COLOR.a; }\n`,
      'utf8'
    );
    const fxDir = path.join(root, 'assets', 'particle', 'ext-mat-fx');
    fs.mkdirSync(fxDir, { recursive: true });
    fs.writeFileSync(
      path.join(fxDir, 'Ext.effect'),
      `<?xml version="1.0"?>\n<ParticleSystem version="2">\n  <Emitter emitterName="OldName">\n    <Required material="shared/M.material" emitterDuration="1.0"/>\n  </Emitter>\n</ParticleSystem>\n`,
      'utf8'
    );

    const res = await executeParticleCli('layer', {
      target_dir: root,
      effect: 'assets/particle/ext-mat-fx/Ext.effect',
      op: 'rename',
      layer: '0',
      name: 'NewName',
      in_place: true,
    });
    expect((res.saved as { count: number }).count).toBe(1);
    expect(fs.readFileSync(sharedMatPath, 'utf8')).toBe(origMat);
    const updatedXml = fs.readFileSync(path.join(fxDir, 'Ext.effect'), 'utf8');
    expect(summarizeEmitters(parseCascadeDoc(updatedXml))[0].name).toBe('NewName');
  });

  test('merge --in-place avoids existing unreferenced files on disk and copies relative shaderinc', async () => {
    const extraDir = path.join(root, 'assets', 'particle', 'extra-fx');
    fs.writeFileSync(
      path.join(extraDir, 'local.shaderinc'),
      `vec3 extraTint() { return vec3(1.0, 0.5, 0.2); }\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(extraDir, 'Halo.shader'),
      `shader_type spatial;\nrender_mode shading_model_particle_unlit, blend_mix;\n#include "local.shaderinc"\nvoid fragment() { ALBEDO = extraTint() * COLOR.rgb; ALPHA = COLOR.a; }\n`,
      'utf8'
    );

    const existingUserFile = path.join(
      root,
      'assets',
      'particle',
      'demo-fx',
      'halo',
      'particle',
      'extra-fx',
      'Halo.shader'
    );
    fs.mkdirSync(path.dirname(existingUserFile), { recursive: true });
    fs.writeFileSync(existingUserFile, '// DO NOT OVERWRITE USER FILE\n', 'utf8');

    const res = await executeParticleCli('merge', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      from: 'assets/particle/extra-fx/Extra.effect',
      prefix: 'halo',
      in_place: true,
    });
    expect(res.addedEmitterCount).toBe(1);
    expect(fs.readFileSync(existingUserFile, 'utf8')).toBe('// DO NOT OVERWRITE USER FILE\n');
    const copiedInc = path.join(
      root,
      'assets',
      'particle',
      'demo-fx',
      'halo_2',
      'particle',
      'extra-fx',
      'local.shaderinc'
    );
    expect(fs.existsSync(copiedInc)).toBe(true);
    const copiedShader = fs.readFileSync(
      path.join(
        root,
        'assets',
        'particle',
        'demo-fx',
        'halo_2',
        'particle',
        'extra-fx',
        'Halo.shader'
      ),
      'utf8'
    );
    expect(copiedShader).toContain('particle/demo-fx/halo_2/particle/extra-fx/local.shaderinc');

    const xmlBuf = fs.readFileSync(path.join(root, 'assets/particle/demo-fx/Demo.effect'));
    expect(() =>
      saveEditedParticleEffect(root, {
        mode: 'overwrite',
        targetPath: 'assets/particle/demo-fx/Demo.effect',
        entry: 'particle/demo-fx/Demo.effect',
        createOnlyPaths: ['particle/demo-fx/halo/particle/extra-fx/Halo.shader'],
        files: [
          {
            path: 'particle/demo-fx/halo/particle/extra-fx/Halo.shader',
            data: Buffer.from('clobber').toString('base64'),
          },
          { path: 'particle/demo-fx/Demo.effect', data: xmlBuf.toString('base64') },
        ],
      })
    ).toThrow(/冲突/);
    expect(fs.readFileSync(existingUserFile, 'utf8')).toBe('// DO NOT OVERWRITE USER FILE\n');
  });

  test('CLI accepts --layer alias on scale and rejects unknown options or extra positionals', async () => {
    const res = await executeParticleCli('scale', {
      target_dir: root,
      effect: 'assets/particle/demo-fx/Demo.effect',
      layer: '0',
      duration: '2',
      out_slug: 'demo-layer-alias',
    });
    const xml = fs.readFileSync(path.join(root, (res.saved as { path: string }).path), 'utf8');
    const layers = summarizeEmitters(parseCascadeDoc(xml));
    expect(layers[0].duration).toBeCloseTo(4.0, 4);
    expect(layers[1].duration).toBeCloseTo(1.5, 4);

    await expect(
      executeParticleCli('scale', {
        target_dir: root,
        effect: 'assets/particle/demo-fx/Demo.effect',
        duration: '2',
        unknown_flag: '1',
        out_slug: 'demo-bad-opt',
      })
    ).rejects.toThrow(/不支持参数/);

    await expect(
      executeParticleCli(
        'scale',
        {
          target_dir: root,
          effect: 'assets/particle/demo-fx/Demo.effect',
          duration: '2',
          out_slug: 'demo-bad-pos',
        },
        ['stray-arg']
      )
    ).rejects.toThrow(/多余位置参数/);

    const origXml = fs.readFileSync(path.join(root, 'assets/particle/demo-fx/Demo.effect'), 'utf8');
    await expect(
      executeParticleCli('scale', {
        target_dir: root,
        effect: 'assets/particle/demo-fx/Demo.effect',
        duration: '2',
        layer: '',
        in_place: true,
      })
    ).rejects.toThrow(/不能为空/);
    await expect(
      executeParticleCli('scale', {
        target_dir: root,
        effect: 'assets/particle/demo-fx/Demo.effect',
        duration: '2',
        layers: '   ',
        in_place: true,
      })
    ).rejects.toThrow(/不能为空/);
    expect(fs.readFileSync(path.join(root, 'assets/particle/demo-fx/Demo.effect'), 'utf8')).toBe(
      origXml
    );
  });
});
