import {
  applyGlobalAdjustments,
  applyShaderAlbedoTint,
  deleteEmitter,
  detectShaderBlendMode,
  duplicateEmitter,
  estimateEffectDuration,
  mergeEmittersFromBundle,
  parseCascadeDoc,
  renameEmitter,
  reorderEmitter,
  serializeCascadeDoc,
  setEmitterBursts,
  setEmitterColorCurve,
  setEmitterEnabled,
  setEmitterSpawnRate,
  summarizeEmitters,
  toggleShaderBlendMode,
  updateEmitterRequired,
} from '../cascadeXml.js';

const COMPLEX_CLOUD_XML = `<?xml version="1.0" encoding="utf-8"?>
<ParticleSystem version="2" useFixedRelativeBoundingBox="true" warmupTime="1.2">
    <FixedRelativeBoundingBox min="-4.0 -1.7 -3.2" max="4.9 4.4 3.9" />
    <!-- Primary crown -->
    <Emitter emitterName="RecoilCrown">
        <Required material="BorePetal.material" emitterOrigin="-1.0 1.1 -0.2" emitterDuration="0.41" emitterLoops="1" useLocalSpace="false" screenAlignment="Square" />
        <Spawn>
            <Rate type="Constant" constant="0.0" />
            <BurstList>
                <Burst count="1" time="0.0" />
            </BurstList>
        </Spawn>
        <TypeDataMesh mesh="MuzzleCrown.mdl" />
        <Modules>
            <Module type="Lifetime">
                <Lifetime type="Constant" constant="0.315" />
            </Module>
            <Module type="Size">
                <StartSize type="Constant" constant="1.2 1.2 1.2" />
            </Module>
            <Module type="ColorOverLife">
                <ColorOverLife type="ConstantCurve">
                    <Point inVal="0.0" outVal="1.0 1.0 1.0" />
                    <Point inVal="1.0" outVal="0.35 0.77 1.0" />
                </ColorOverLife>
                <AlphaOverLife type="ConstantCurve">
                    <Point inVal="0.0" outVal="0.7" />
                    <Point inVal="1.0" outVal="0.0" />
                </AlphaOverLife>
            </Module>
            <Module type="ParameterDynamic">
                <DynamicParam index="0" paramName="Age" valueMethod="UserSet" spawnTimeOnly="false">
                    <ParamValue type="ConstantCurve">
                        <Point inVal="0.0" outVal="0.0" />
                        <Point inVal="1.0" outVal="1.0" />
                    </ParamValue>
                </DynamicParam>
            </Module>
        </Modules>
    </Emitter>
    <Emitter emitterName="LeapingArcs">
        <Required material="JumpWire.material" emitterDelay="0.05" emitterDuration="0.8" emitterLoops="0" />
        <Spawn>
            <Rate type="Constant" constant="12" />
        </Spawn>
        <TypeDataBeam2 />
        <Modules>
            <Module type="Lifetime_Seeded">
                <Lifetime type="Uniform" min="0.2" max="0.4" />
            </Module>
            <Module type="BeamNoise">
                <NoiseRange type="Constant" constant="0.3 0.3 0.3" />
            </Module>
        </Modules>
    </Emitter>
</ParticleSystem>
`;

describe('cascadeXml lossless engine', () => {
  test('parses complex cloud .effect XML and round-trips unknown modules & comments losslessly', () => {
    const doc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    const list = summarizeEmitters(doc);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      name: 'RecoilCrown',
      kind: 'mesh',
      mesh: 'MuzzleCrown.mdl',
      material: 'BorePetal.material',
      enabled: true,
      duration: 0.41,
      loops: 1,
      origin: [-1, 1.1, -0.2],
      bursts: [{ count: 1, time: 0 }],
    });
    expect(list[1]).toMatchObject({
      name: 'LeapingArcs',
      kind: 'beam',
      delay: 0.05,
      duration: 0.8,
      loops: 0,
      spawnRate: 12,
    });
    expect(estimateEffectDuration(doc)).toBeGreaterThanOrEqual(0.85);

    const out = serializeCascadeDoc(doc);
    expect(out).toContain('FixedRelativeBoundingBox');
    expect(out).toContain('<!-- Primary crown -->');
    expect(out).toContain('ParameterDynamic');
    expect(out).toContain('BeamNoise');
    expect(out).toContain('TypeDataMesh mesh="MuzzleCrown.mdl"');
    expect(out).toContain('TypeDataBeam2');
  });

  test('supports layer hide, solo preview filtering, rename, duplicate, reorder, and delete', () => {
    const doc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    setEmitterEnabled(doc, 0, false);
    expect(summarizeEmitters(doc)[0].enabled).toBe(false);

    // Solo filter strips non-visible emitters only from preview XML
    const soloXml = serializeCascadeDoc(doc, { visibleEmitterIndices: new Set([1]) });
    expect(soloXml).not.toContain('RecoilCrown');
    expect(soloXml).toContain('LeapingArcs');

    // Full save retains disabled emitter unless stripDisabled is requested
    const fullXml = serializeCascadeDoc(doc);
    expect(fullXml).toContain('emitterName="RecoilCrown" enabled="false"');
    const strippedXml = serializeCascadeDoc(doc, { stripDisabled: true });
    expect(strippedXml).not.toContain('RecoilCrown');

    renameEmitter(doc, 1, 'ArcBolt');
    const dupIdx = duplicateEmitter(doc, 1);
    expect(dupIdx).toBe(2);
    expect(summarizeEmitters(doc).map((e) => e.name)).toEqual([
      'RecoilCrown',
      'ArcBolt',
      'ArcBolt_2',
    ]);

    reorderEmitter(doc, 2, 0);
    expect(summarizeEmitters(doc)[0].name).toBe('ArcBolt_2');

    expect(deleteEmitter(doc, 0)).toBe(true);
    expect(summarizeEmitters(doc)).toHaveLength(2);
  });

  test('mutates timing, spawn, color curves, global tint/scale, and shader blend modes', () => {
    const doc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    updateEmitterRequired(doc, 0, { delay: 0.25, duration: 1.5, origin: [1, 2, 3] });
    setEmitterSpawnRate(doc, 0, 24);
    setEmitterBursts(doc, 0, [
      { count: 5, time: 0.1 },
      { count: 8, time: 0.4 },
    ]);
    setEmitterColorCurve(
      doc,
      0,
      [
        { inVal: 0, r: 1, g: 0.2, b: 0.1 },
        { inVal: 1, r: 0.5, g: 0.1, b: 0 },
      ],
      [
        { inVal: 0, a: 1 },
        { inVal: 1, a: 0 },
      ]
    );
    applyGlobalAdjustments(doc, { sizeFactor: 2, durationFactor: 1.5, tintRgb: [1, 0.3, 0.1] });

    const summary = summarizeEmitters(doc)[0];
    expect(summary.delay).toBeCloseTo(0.375, 2);
    expect(summary.duration).toBeCloseTo(2.25, 2);
    expect(summary.spawnRate).toBe(24);
    expect(summary.bursts).toHaveLength(2);
    expect(summary.startSize).toEqual([2.4, 2.4, 2.4]);

    const shader =
      'shader_type spatial;\nrender_mode shading_model_particle_unlit, blend_mix;\nvoid fragment() {\n    ALBEDO = vec3(0.01, 0.5, 1.2);\n}\n';
    expect(detectShaderBlendMode(shader)).toBe('blend_mix');
    const added = toggleShaderBlendMode(shader, 'blend_add');
    expect(detectShaderBlendMode(added)).toBe('blend_add');
    const tinted = applyShaderAlbedoTint(added, [1, 0.3, 0.1], 0.9);
    expect(tinted).toContain('/* __maker_tint__ */');
    expect(tinted).toContain('vec3(1, 0.3, 0.1)');
    const cleared = applyShaderAlbedoTint(tinted, null);
    expect(cleared).not.toContain('__maker_tint__');
  });

  test('merges selected emitters from another bundle with collision-free prefixed dependencies', () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const targetDoc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    const targetFiles = new Map<string, Uint8Array>([
      [
        'BorePetal.material',
        encoder.encode('<material><surfaceshader name="BorePetal.shader"/></material>'),
      ],
    ]);

    const sourceXml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="RecoilCrown">
    <Required material="BorePetal.material" emitterDuration="1.0" emitterLoops="0" />
    <TypeDataMesh mesh="Ring.mdl" />
  </Emitter>
</ParticleSystem>`;
    const sourceFiles = new Map<string, Uint8Array>([
      [
        'BorePetal.material',
        encoder.encode(
          '<material><surfaceshader name="Spark.shader"/><texture name="Glow.png"/></material>'
        ),
      ],
      ['Spark.shader', encoder.encode('#include "Common.shaderinc"\nrender_mode blend_add;')],
      ['Common.shaderinc', encoder.encode('// inc')],
      ['Glow.png', new Uint8Array([1, 2, 3])],
      ['Glow.xml', encoder.encode('<texture/>')],
      ['Ring.mdl', new Uint8Array([4, 5, 6])],
    ]);

    const res = mergeEmittersFromBundle({
      targetDoc,
      targetFiles,
      sourceXml,
      sourceFiles,
      emitterIndices: [0],
      prefix: 'extra_fx',
    });

    expect(res.addedCount).toBe(1);
    expect(summarizeEmitters(targetDoc).map((e) => e.name)).toEqual([
      'RecoilCrown',
      'LeapingArcs',
      'RecoilCrown_2',
    ]);
    expect(summarizeEmitters(targetDoc)[2].material).toBe('extra_fx/BorePetal.material');
    expect(summarizeEmitters(targetDoc)[2].mesh).toBe('extra_fx/Ring.mdl');
    expect(decoder.decode(targetFiles.get('extra_fx/BorePetal.material'))).toContain(
      'extra_fx/Spark.shader'
    );
    expect(decoder.decode(targetFiles.get('extra_fx/BorePetal.material'))).toContain(
      'extra_fx/Glow.png'
    );
    expect(decoder.decode(targetFiles.get('extra_fx/Spark.shader'))).toContain(
      'extra_fx/Common.shaderinc'
    );
    expect(targetFiles.has('extra_fx/Glow.xml')).toBe(true);
    expect(targetFiles.has('extra_fx/Ring.mdl')).toBe(true);
  });

  test('applyGlobalAdjustments respects targetIndices when Solo is active', () => {
    const doc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    const before = summarizeEmitters(doc);
    applyGlobalAdjustments(doc, {
      durationFactor: 2,
      targetIndices: new Set([1]),
    });
    const after = summarizeEmitters(doc);
    expect(after[0].duration).toBeCloseTo(before[0].duration, 4);
    expect(after[1].duration).toBeCloseTo(before[1].duration * 2, 4);
  });

  test('shader tint/blend helpers respect fragment() scope with light() and ignore comments', () => {
    const src = `shader_type spatial;
// note: previously blend_add
render_mode shading_model_particle_unlit, blend_mix, depth_draw_never;
void fragment() {
    if (true) { ALBEDO = COLOR.rgb; }
}
void light() {
    DIFFUSE_LIGHT = vec3(1.0);
}`;
    expect(detectShaderBlendMode(src)).toBe('blend_mix');
    const toggled = toggleShaderBlendMode(src, 'blend_add');
    expect(toggled).toContain('// note: previously blend_add');
    expect(toggled).toContain('render_mode shading_model_particle_unlit, blend_add,');

    const tinted = applyShaderAlbedoTint(src, [1, 0.2, 0.2], 0.9);
    expect(tinted.indexOf('__maker_tint__')).toBeLessThan(tinted.indexOf('void light()'));
  });

  test('mergeEmittersFromBundle auto-dedupes repeated prefixes without clobbering files', () => {
    const encoder = new TextEncoder();
    const targetDoc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    const targetFiles = new Map<string, Uint8Array>([
      ['dup_fx/Glow.png', new Uint8Array([9, 9, 9])],
    ]);
    const sourceXml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="ExtraSpark">
    <Required material="Spark.material" emitterDuration="1.0" emitterLoops="0" />
  </Emitter>
</ParticleSystem>`;
    const sourceFiles = new Map<string, Uint8Array>([
      [
        'Spark.material',
        encoder.encode('<material><surfacetexture name="tex" texture="Glow.png"/></material>'),
      ],
      ['Glow.png', new Uint8Array([1, 2, 3])],
    ]);

    const res = mergeEmittersFromBundle({
      targetDoc,
      targetFiles,
      sourceXml,
      sourceFiles,
      emitterIndices: [0],
      prefix: 'dup_fx',
    });
    expect(res.addedCount).toBe(1);
    expect(targetFiles.get('dup_fx/Glow.png')).toEqual(new Uint8Array([9, 9, 9]));
    expect(targetFiles.get('dup_fx_2/Glow.png')).toEqual(new Uint8Array([1, 2, 3]));
  });

  test('tintEmitterColor preserves ColorOverLife Point interpMode attributes', () => {
    const xml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="Blink">
    <Required material="Blink.material" emitterDuration="1.0" />
    <Modules>
      <Module type="ColorOverLife">
        <ColorOverLife type="ConstantCurve">
          <Point inVal="0" outVal="0.2 0.4 1.0" interpMode="Constant" />
          <Point inVal="1" outVal="0.8 0.9 1.0" interpMode="CurveAuto" />
        </ColorOverLife>
      </Module>
    </Modules>
  </Emitter>
</ParticleSystem>`;
    const doc = parseCascadeDoc(xml);
    applyGlobalAdjustments(doc, { tintRgb: [1, 0.2, 0.1], tintStrength: 0.85 });
    const out = serializeCascadeDoc(doc);
    expect(out).toContain('interpMode="Constant"');
    expect(out).toContain('interpMode="CurveAuto"');
  });

  test('applyGlobalAdjustments scales UniformCurve Lifetime distributions', () => {
    const xml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="UniformLife">
    <Required material="A.material" emitterDuration="1.0" />
    <Modules>
      <Module type="Lifetime">
        <Lifetime type="UniformCurve">
          <Point inVal="0" min="0.5" max="1.0" />
          <Point inVal="1" min="1.0" max="2.0" />
        </Lifetime>
      </Module>
    </Modules>
  </Emitter>
</ParticleSystem>`;
    const doc = parseCascadeDoc(xml);
    applyGlobalAdjustments(doc, { durationFactor: 2 });
    const out = serializeCascadeDoc(doc);
    expect(out).toContain('min="1" max="2"');
    expect(out).toContain('min="2" max="4"');
  });

  test('mergeEmittersFromBundle resolves nested material and mesh refs relative to sourceEntryPath', () => {
    const encoder = new TextEncoder();
    const targetDoc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    const targetFiles = new Map<string, Uint8Array>();
    const sourceXml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="NestedMesh">
    <Required material="Glow.material" emitterDuration="1.0" />
    <TypeDataMesh mesh="Orb.mdl" />
  </Emitter>
</ParticleSystem>`;
    const sourceFiles = new Map<string, Uint8Array>([
      [
        'fx/Glow.material',
        encoder.encode('<material><surfacetexture name="t" texture="Glow.png"/></material>'),
      ],
      ['fx/Glow.png', new Uint8Array([7, 8, 9])],
      ['fx/Orb.mdl', new Uint8Array([4, 5, 6])],
    ]);
    const res = mergeEmittersFromBundle({
      targetDoc,
      targetFiles,
      sourceXml,
      sourceFiles,
      sourceEntryPath: 'fx/Foo.effect',
      emitterIndices: [0],
      prefix: 'nested',
    });
    expect(res.addedCount).toBe(1);
    expect(targetFiles.has('nested/fx/Glow.material')).toBe(true);
    expect(targetFiles.has('nested/fx/Glow.png')).toBe(true);
    expect(targetFiles.has('nested/fx/Orb.mdl')).toBe(true);
    const outXml = serializeCascadeDoc(targetDoc);
    expect(outXml).toContain('material="nested/fx/Glow.material"');
    expect(outXml).toContain('mesh="nested/fx/Orb.mdl"');
  });

  test('mergeEmittersFromBundle prefers bundle root over entry-relative for materials/meshes while keeping relative shader includes first', () => {
    const encoder = new TextEncoder();
    const targetDoc = parseCascadeDoc(COMPLEX_CLOUD_XML);
    const targetFiles = new Map<string, Uint8Array>();
    const sourceXml = `<?xml version="1.0"?>
<ParticleSystem version="2">
  <Emitter emitterName="RootLayer">
    <Required material="Glow.material" emitterDuration="1.0" />
    <TypeDataMesh mesh="Orb.mdl" />
  </Emitter>
  <Emitter emitterName="NestedLayer">
    <Required material="fx/Glow.material" emitterDuration="1.0" />
    <TypeDataMesh mesh="fx/Orb.mdl" />
  </Emitter>
</ParticleSystem>`;
    const sourceFiles = new Map<string, Uint8Array>([
      ['Glow.material', encoder.encode('<material><surfaceshader name="root.shader"/></material>')],
      ['root.shader', encoder.encode('// root shader')],
      ['Orb.mdl', new Uint8Array([1, 1, 1])],
      [
        'fx/Glow.material',
        encoder.encode('<material><surfaceshader name="fx/custom.shader"/></material>'),
      ],
      ['fx/custom.shader', encoder.encode('#include "common.shaderinc"\nvoid main(){}')],
      ['fx/common.shaderinc', encoder.encode('// nested include')],
      ['common.shaderinc', encoder.encode('// root include')],
      ['fx/Orb.mdl', new Uint8Array([2, 2, 2])],
    ]);
    const res = mergeEmittersFromBundle({
      targetDoc,
      targetFiles,
      sourceXml,
      sourceFiles,
      sourceEntryPath: 'fx/Foo.effect',
      emitterIndices: [0, 1],
      prefix: 'same',
    });
    expect(res.addedCount).toBe(2);
    expect(targetFiles.has('same/Glow.material')).toBe(true);
    expect(targetFiles.has('same/Orb.mdl')).toBe(true);
    expect(targetFiles.has('same/fx/Glow.material')).toBe(true);
    expect(targetFiles.has('same/fx/Orb.mdl')).toBe(true);
    // Shader include still resolves relative sibling before root
    expect(targetFiles.has('same/fx/common.shaderinc')).toBe(true);
    expect(targetFiles.has('same/common.shaderinc')).toBe(false);
    const outXml = serializeCascadeDoc(targetDoc);
    expect(outXml).toContain('material="same/Glow.material"');
    expect(outXml).toContain('mesh="same/Orb.mdl"');
    expect(outXml).toContain('material="same/fx/Glow.material"');
    expect(outXml).toContain('mesh="same/fx/Orb.mdl"');
  });
});
