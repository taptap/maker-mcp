import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MakerCanvasFiles } from '../files.js';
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
});
