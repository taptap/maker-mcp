import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error pngjs does not ship declarations.
import pngjs from 'pngjs';
import {
  listProjectParticles,
  projectParticleBundle,
  type ParticleBundle,
} from '../console/particleFiles.js';

interface PngRaster {
  width: number;
  height: number;
  data: Buffer;
}

const PNG = pngjs.PNG as {
  sync: {
    read(bytes: Buffer): PngRaster;
    write(image: PngRaster): Buffer;
  };
};
import { normalizeRelativePath, resolveExisting } from '../console/projectAssets.js';
import { ConsoleError } from '../console/types.js';
import {
  applyGlobalAdjustments,
  applyShaderAlbedoTint,
  deleteEmitter,
  detectShaderBlendMode,
  duplicateEmitter,
  estimateEffectDuration,
  hexToRgb,
  mergeEmittersFromBundle,
  parseCascadeDoc,
  renameEmitter,
  reorderEmitter,
  scaleEmitterVelocity,
  serializeCascadeDoc,
  setEmitterEnabled,
  summarizeEmitters,
  toggleShaderBlendMode,
  type CascadeEmitterSummary,
} from './cascadeXml.js';
import { saveEditedParticleEffect } from './store.js';

export type CliOptions = Record<string, string | boolean>;

const MAX_TEXTURE_BYTES = 20 * 1024 * 1024;
const ALLOWED_TEXTURE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tga', '.dds', '.ktx']);
const HEX_COLOR_RE = /^#?([0-9a-f]{6})$/i;

export interface ParticleTextureSlotInfo {
  path: string;
  ext: string;
  bytes: number;
  materials: string[];
  usedByLayers: Array<{ index: number; name: string }>;
}

export interface ParticleShaderSlotInfo {
  path: string;
  blendMode: 'blend_add' | 'blend_mix' | 'unknown';
  materials: string[];
  usedByLayers: Array<{ index: number; name: string }>;
}

export interface ParticleLayerInspectInfo extends CascadeEmitterSummary {
  shader: string | null;
  blendMode: 'blend_add' | 'blend_mix' | 'unknown' | null;
  textures: string[];
}

export interface ParticleInspectResult {
  ok: true;
  action: 'inspect';
  targetDir: string;
  effect: string;
  entry: string;
  duration: number;
  fileCount: number;
  layers: ParticleLayerInspectInfo[];
  textureSlots: ParticleTextureSlotInfo[];
  shaders: ParticleShaderSlotInfo[];
}

function stringOption(options: CliOptions, key: string): string | undefined {
  const val = options[key];
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function booleanOption(options: CliOptions, key: string): boolean {
  return options[key] === true;
}

function numberOption(options: CliOptions, key: string): number | undefined {
  const raw = stringOption(options, key);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new ConsoleError(`参数 --${key.replace(/_/g, '-')} 必须是合法数字（收到：${raw}）。`);
  }
  return num;
}

function requireTargetDir(options: CliOptions): string {
  const raw = stringOption(options, 'target_dir');
  if (!raw) {
    throw new ConsoleError('缺少必填参数 --target-dir PATH（请指定已校验的本地项目目录）。');
  }
  const abs = path.resolve(raw);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new ConsoleError(`项目目录不存在：${abs}`);
  }
  if (!stat.isDirectory()) {
    throw new ConsoleError(`--target-dir 必须是目录：${abs}`);
  }
  return fs.realpathSync.native(abs);
}

function requireEffectPath(options: CliOptions): string {
  const raw = stringOption(options, 'effect');
  if (!raw) {
    throw new ConsoleError('缺少必填参数 --effect assets/particle/.../Foo.effect。');
  }
  return normalizeRelativePath(raw);
}

function resolveWriteMode(
  options: CliOptions
): { mode: 'save-as'; slug: string } | { mode: 'overwrite' } {
  const slug = stringOption(options, 'out_slug');
  const inPlace = booleanOption(options, 'in_place');
  if (slug && inPlace) {
    throw new ConsoleError('--out-slug 与 --in-place 不能同时使用，请二选一。');
  }
  if (!slug && !inPlace) {
    throw new ConsoleError(
      '写操作必须显式指定保存目标：使用 --out-slug <新目录名> 另存为新粒子（推荐），或显式传 --in-place 原地覆盖。'
    );
  }
  return slug ? { mode: 'save-as', slug } : { mode: 'overwrite' };
}

function resolveBundleRef(
  files: Map<string, Buffer>,
  baseFile: string,
  ref: string
): string | null {
  const trimmed = ref.trim();
  if (!trimmed) return null;
  const direct = path.posix.normalize(trimmed);
  if (files.has(direct)) return direct;
  const dir = path.posix.dirname(baseFile);
  if (dir && dir !== '.') {
    const joined = path.posix.normalize(path.posix.join(dir, trimmed));
    if (files.has(joined)) return joined;
  }
  const stripped = direct.startsWith('assets/') ? direct.slice('assets/'.length) : direct;
  if (files.has(stripped)) return stripped;
  return null;
}

function parseMaterialRefs(materialXml: string): { shader: string | null; textures: string[] } {
  let shader: string | null = null;
  const textures: string[] = [];
  const seen = new Set<string>();
  const tokenRe = /<!--[\s\S]*?-->|<(surfaceshader|surfacetexture|texture)\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(materialXml)) !== null) {
    const tagName = match[1]?.toLowerCase();
    if (!tagName) continue;
    const tagText = match[0];
    if (tagName === 'surfaceshader') {
      if (!shader) {
        const shaderMatch = tagText.match(/\bname\s*=\s*["']([^"']+)["']/i);
        if (shaderMatch?.[1]) shader = shaderMatch[1].trim();
      }
      continue;
    }
    const attrRe =
      tagName === 'surfacetexture'
        ? /\btexture\s*=\s*["']([^"']+)["']/i
        : /\bname\s*=\s*["']([^"']+)["']/i;
    const attrMatch = tagText.match(attrRe);
    if (attrMatch?.[1]) {
      const ref = attrMatch[1].trim();
      if (ref && !seen.has(ref)) {
        seen.add(ref);
        textures.push(ref);
      }
    }
  }
  return { shader, textures };
}

function inspectBundleResources(
  bundle: ParticleBundle,
  summaries: CascadeEmitterSummary[]
): {
  layers: ParticleLayerInspectInfo[];
  textureSlots: ParticleTextureSlotInfo[];
  shaders: ParticleShaderSlotInfo[];
} {
  const texMap = new Map<string, ParticleTextureSlotInfo>();
  const shaderMap = new Map<string, ParticleShaderSlotInfo>();
  const layers: ParticleLayerInspectInfo[] = [];

  for (const layer of summaries) {
    let resolvedShader: string | null = null;
    let blendMode: 'blend_add' | 'blend_mix' | 'unknown' | null = null;
    const layerTextures: string[] = [];
    const matPath = layer.material
      ? resolveBundleRef(bundle.files, bundle.entry, layer.material)
      : null;
    if (matPath) {
      const matBuf = bundle.files.get(matPath);
      if (matBuf) {
        const refs = parseMaterialRefs(matBuf.toString('utf8'));
        if (refs.shader) {
          resolvedShader = resolveBundleRef(bundle.files, matPath, refs.shader);
          if (resolvedShader) {
            const shBuf = bundle.files.get(resolvedShader);
            blendMode = shBuf ? detectShaderBlendMode(shBuf.toString('utf8')) : 'unknown';
            let entry = shaderMap.get(resolvedShader);
            if (!entry) {
              entry = { path: resolvedShader, blendMode, materials: [], usedByLayers: [] };
              shaderMap.set(resolvedShader, entry);
            }
            if (!entry.materials.includes(matPath)) entry.materials.push(matPath);
            if (!entry.usedByLayers.some((u) => u.index === layer.index)) {
              entry.usedByLayers.push({ index: layer.index, name: layer.name });
            }
          }
        }
        for (const texRef of refs.textures) {
          const texPath = resolveBundleRef(bundle.files, matPath, texRef);
          if (!texPath) continue;
          if (!layerTextures.includes(texPath)) layerTextures.push(texPath);
          let slot = texMap.get(texPath);
          if (!slot) {
            const texBuf = bundle.files.get(texPath);
            slot = {
              path: texPath,
              ext: path.posix.extname(texPath).toLowerCase(),
              bytes: texBuf ? texBuf.length : 0,
              materials: [],
              usedByLayers: [],
            };
            texMap.set(texPath, slot);
          }
          if (!slot.materials.includes(matPath)) slot.materials.push(matPath);
          if (!slot.usedByLayers.some((u) => u.index === layer.index)) {
            slot.usedByLayers.push({ index: layer.index, name: layer.name });
          }
        }
      }
    }
    layers.push({
      ...layer,
      shader: resolvedShader,
      blendMode,
      textures: layerTextures,
    });
  }

  // Also surface unreferenced image files already present in the bundle so inspect stays complete.
  for (const [filePath, data] of bundle.files) {
    const ext = path.posix.extname(filePath).toLowerCase();
    if (!ALLOWED_TEXTURE_EXT.has(ext) || texMap.has(filePath)) continue;
    texMap.set(filePath, {
      path: filePath,
      ext,
      bytes: data.length,
      materials: [],
      usedByLayers: [],
    });
  }

  const textureSlots = Array.from(texMap.values()).sort(
    (a, b) => b.usedByLayers.length - a.usedByLayers.length || a.path.localeCompare(b.path)
  );
  const shaders = Array.from(shaderMap.values()).sort(
    (a, b) => b.usedByLayers.length - a.usedByLayers.length || a.path.localeCompare(b.path)
  );
  return { layers, textureSlots, shaders };
}

function resolveLayerSelector(
  summaries: CascadeEmitterSummary[],
  selector: string
): CascadeEmitterSummary {
  const trimmed = selector.trim();
  if (/^\d+$/.test(trimmed)) {
    const idx = Number(trimmed);
    const found = summaries.find((s) => s.index === idx);
    if (!found) {
      throw new ConsoleError(
        `图层索引越界：${idx}（当前共 ${summaries.length} 层，有效范围 0..${Math.max(0, summaries.length - 1)}）。`
      );
    }
    return found;
  }
  const matches = summaries.filter((s) => s.name === trimmed);
  if (matches.length === 0) {
    throw new ConsoleError(`未找到名为 "${trimmed}" 的 Emitter 图层。`);
  }
  if (matches.length > 1) {
    throw new ConsoleError(
      `存在多个同名图层 "${trimmed}"（索引：${matches.map((m) => m.index).join(', ')}），请改用索引指定。`
    );
  }
  return matches[0];
}

function resolveLayerListOption(
  summaries: CascadeEmitterSummary[],
  raw: string | undefined,
  defaultToEnabledOnly: boolean
): number[] {
  if (!raw) {
    const chosen = defaultToEnabledOnly
      ? summaries.filter((s) => s.enabled).map((s) => s.index)
      : summaries.map((s) => s.index);
    if (chosen.length === 0) {
      throw new ConsoleError('当前没有处于启用状态的图层，请先启用图层或通过 --layers 显式指定。');
    }
    return chosen;
  }
  const tokens = raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    throw new ConsoleError('--layers 不能为空。');
  }
  const result: number[] = [];
  const seen = new Set<number>();
  for (const token of tokens) {
    const layer = resolveLayerSelector(summaries, token);
    if (!seen.has(layer.index)) {
      seen.add(layer.index);
      result.push(layer.index);
    }
  }
  return result;
}

const ALLOWED_OPTIONS_BY_ACTION: Record<string, ReadonlySet<string>> = {
  list: new Set(['target_dir', 'json', 'help', 'h']),
  inspect: new Set(['target_dir', 'effect', 'json', 'help', 'h']),
  tint: new Set([
    'target_dir',
    'effect',
    'color',
    'strength',
    'layers',
    'layer',
    'out_slug',
    'in_place',
    'force',
    'json',
    'help',
    'h',
  ]),
  scale: new Set([
    'target_dir',
    'effect',
    'size',
    'duration',
    'velocity',
    'layers',
    'layer',
    'out_slug',
    'in_place',
    'force',
    'json',
    'help',
    'h',
  ]),
  'swap-texture': new Set([
    'target_dir',
    'effect',
    'slot',
    'file',
    'no_premultiply',
    'out_slug',
    'in_place',
    'force',
    'json',
    'help',
    'h',
  ]),
  blend: new Set([
    'target_dir',
    'effect',
    'layer',
    'shader',
    'mode',
    'out_slug',
    'in_place',
    'force',
    'json',
    'help',
    'h',
  ]),
  layer: new Set([
    'target_dir',
    'effect',
    'op',
    'layer',
    'name',
    'to',
    'out_slug',
    'in_place',
    'force',
    'json',
    'help',
    'h',
  ]),
  merge: new Set([
    'target_dir',
    'effect',
    'from',
    'layers',
    'layer',
    'prefix',
    'out_slug',
    'in_place',
    'force',
    'json',
    'help',
    'h',
  ]),
};

function assertAllowedOptions(action: string, options: CliOptions, positionals: string[]): void {
  const allowed = ALLOWED_OPTIONS_BY_ACTION[action];
  if (!allowed) {
    throw new ConsoleError(
      `未知 particle 子命令：${action || '(空)'}。支持：list, inspect, tint, scale, swap-texture, blend, layer, merge。`
    );
  }
  if (positionals.length > 0) {
    throw new ConsoleError(`子命令 ${action} 不接受多余位置参数：${positionals.join(' ')}`);
  }
  const unknown: string[] = [];
  for (const key of Object.keys(options)) {
    if (!allowed.has(key)) {
      unknown.push('--' + key.replace(/_/g, '-'));
    }
  }
  if (unknown.length > 0) {
    throw new ConsoleError(`子命令 ${action} 不支持参数：${unknown.join(', ')}`);
  }
}

function readLayerListArg(options: CliOptions): string | undefined {
  const hasLayers =
    Object.prototype.hasOwnProperty.call(options, 'layers') && options.layers !== undefined;
  const hasLayer =
    Object.prototype.hasOwnProperty.call(options, 'layer') && options.layer !== undefined;
  if (hasLayers && hasLayer) {
    throw new ConsoleError('参数 --layers 与 --layer 不能同时使用，请二选一。');
  }
  if (!hasLayers && !hasLayer) {
    return undefined;
  }
  const flag = hasLayers ? '--layers' : '--layer';
  const raw = hasLayers ? options.layers : options.layer;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ConsoleError(`参数 ${flag} 不能为空。`);
  }
  return raw.trim();
}

function assertInPlaceModifiedScope(
  entry: string,
  changedKeys: ReadonlySet<string>,
  force: boolean
): void {
  if (force) return;
  const entryDir = path.posix.dirname(entry);
  const scopePrefix = entryDir === '.' ? '' : entryDir + '/';
  const outsideModified: string[] = [];
  for (const rel of changedKeys) {
    if (scopePrefix && !rel.startsWith(scopePrefix)) {
      outsideModified.push('assets/' + rel);
    }
  }
  if (outsideModified.length > 0) {
    throw new ConsoleError(
      `--in-place 检测到修改会波及粒子目录之外的共享文件（${outsideModified.join(', ')}）。为避免影响其他特效，请改用 --out-slug <新目录名>，或在确认影响后加 --force。`,
      409
    );
  }
}

function persistBundle(
  root: string,
  effectRel: string,
  entry: string,
  nextFiles: Map<string, Buffer>,
  changedKeys: ReadonlySet<string>,
  createOnlyKeys: ReadonlySet<string>,
  duration: number,
  writeMode: { mode: 'save-as'; slug: string } | { mode: 'overwrite' },
  force: boolean
) {
  if (writeMode.mode === 'overwrite') {
    assertInPlaceModifiedScope(entry, changedKeys, force);
    const filesPayload: Array<{ path: string; data: string }> = [];
    for (const rel of changedKeys) {
      const data = nextFiles.get(rel);
      if (data) filesPayload.push({ path: rel, data: data.toString('base64') });
    }
    return saveEditedParticleEffect(root, {
      mode: 'overwrite',
      targetPath: effectRel,
      entry,
      duration,
      files: filesPayload,
      ...(createOnlyKeys.size > 0 ? { createOnlyPaths: Array.from(createOnlyKeys) } : {}),
    });
  }
  const filesPayload = Array.from(nextFiles.entries()).map(([rel, data]) => ({
    path: rel,
    data: data.toString('base64'),
  }));
  return saveEditedParticleEffect(root, {
    mode: 'save-as',
    slug: writeMode.slug,
    entry,
    duration,
    files: filesPayload,
  });
}

function validateImageSignature(ext: string, bytes: Buffer): void {
  if (ext === '.png') {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (bytes.length < 8 || !bytes.subarray(0, 8).equals(sig)) {
      throw new ConsoleError('输入文件不是有效的 PNG 图片（文件头校验失败）。');
    }
    return;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
      throw new ConsoleError('输入文件不是有效的 JPEG 图片（文件头校验失败）。');
    }
    return;
  }
  if (ext === '.webp') {
    if (
      bytes.length < 12 ||
      bytes.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      bytes.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      throw new ConsoleError('输入文件不是有效的 WebP 图片（文件头校验失败）。');
    }
  }
}

export function premultiplyPngAlpha(bytes: Buffer): {
  buffer: Buffer;
  width: number;
  height: number;
  premultiplied: boolean;
} {
  let png: PngRaster;
  try {
    png = PNG.sync.read(bytes);
  } catch (err) {
    throw new ConsoleError(`PNG 解码失败：${(err as Error).message}`);
  }
  let hasAlpha = false;
  const data = png.data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) {
      hasAlpha = true;
      break;
    }
  }
  if (!hasAlpha) {
    return { buffer: bytes, width: png.width, height: png.height, premultiplied: false };
  }
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 255) {
      data[i] = Math.round((data[i] * a) / 255);
      data[i + 1] = Math.round((data[i + 1] * a) / 255);
      data[i + 2] = Math.round((data[i + 2] * a) / 255);
    }
  }
  return {
    buffer: PNG.sync.write(png),
    width: png.width,
    height: png.height,
    premultiplied: true,
  };
}

function normalizeExt(ext: string): string {
  const lower = ext.toLowerCase();
  return lower === '.jpeg' ? '.jpg' : lower;
}

function printParticleHelp(): void {
  const lines = [
    'Usage: taptap-maker particle <action> --target-dir PATH [options]',
    '',
    'Read-only commands:',
    '  list          --target-dir PATH [--json]',
    '  inspect       --target-dir PATH --effect assets/particle/.../Foo.effect [--json]',
    '',
    'Editing commands (require --out-slug SLUG or --in-place):',
    '  tint          --target-dir PATH --effect PATH --color #RRGGBB [--strength 0.85] [--layers 0,2|Name] (--out-slug SLUG | --in-place) [--force] [--json]',
    '  scale         --target-dir PATH --effect PATH [--size N] [--duration N] [--velocity N] [--layers 0,2|Name] (--out-slug SLUG | --in-place) [--force] [--json]',
    '  swap-texture  --target-dir PATH --effect PATH --slot NAME_OR_PATH --file IMAGE_PATH [--no-premultiply] (--out-slug SLUG | --in-place) [--force] [--json]',
    '  blend         --target-dir PATH --effect PATH (--layer IDX|NAME | --shader PATH) --mode add|mix (--out-slug SLUG | --in-place) [--force] [--json]',
    '  layer         --target-dir PATH --effect PATH --op toggle|enable|disable|rename|duplicate|delete|reorder --layer IDX|NAME [--name TEXT] [--to IDX] (--out-slug SLUG | --in-place) [--force] [--json]',
    '  merge         --target-dir PATH --effect PATH --from OTHER_EFFECT_PATH [--layers 0,1] [--prefix TEXT] (--out-slug SLUG | --in-place) [--force] [--json]',
  ];
  process.stdout.write(lines.join('\n') + '\n');
}

export async function executeParticleCli(
  action: string | undefined,
  options: CliOptions,
  positionals: string[] = []
): Promise<Record<string, unknown>> {
  const act = (action || '').trim().toLowerCase();
  assertAllowedOptions(act, options, positionals);
  const root = requireTargetDir(options);
  const force = booleanOption(options, 'force');

  if (act === 'list') {
    const listed = listProjectParticles(root);
    return {
      ok: true,
      action: 'list',
      targetDir: root,
      count: listed.effects.length,
      truncated: listed.truncated,
      effects: listed.effects,
    };
  }

  const effectRel = requireEffectPath(options);
  const bundle = projectParticleBundle(root, effectRel);
  const entryBuf = bundle.files.get(bundle.entry);
  if (!entryBuf) {
    throw new ConsoleError(`粒子包缺少入口文件：${bundle.entry}`);
  }
  const nextFiles = new Map<string, Buffer>(bundle.files);

  if (act === 'inspect') {
    const inspectDoc = parseCascadeDoc(entryBuf.toString('utf8'));
    const inspectSummaries = summarizeEmitters(inspectDoc);
    const { layers, textureSlots, shaders } = inspectBundleResources(bundle, inspectSummaries);
    const result: ParticleInspectResult = {
      ok: true,
      action: 'inspect',
      targetDir: root,
      effect: effectRel,
      entry: bundle.entry,
      duration: estimateEffectDuration(inspectDoc),
      fileCount: bundle.files.size,
      layers,
      textureSlots,
      shaders,
    };
    return result as unknown as Record<string, unknown>;
  }

  const writeMode = resolveWriteMode(options);
  const readEditableBytes = (rel: string): Buffer => {
    if (writeMode.mode === 'overwrite') {
      const abs = resolveExisting(root, 'assets/' + rel);
      return fs.readFileSync(abs);
    }
    const buf = nextFiles.get(rel);
    if (!buf) throw new ConsoleError(`粒子包缺少文件：${rel}`);
    return buf;
  };
  const doc = parseCascadeDoc(readEditableBytes(bundle.entry).toString('utf8'));
  const summaries = summarizeEmitters(doc);
  const changedKeys = new Set<string>();
  const createOnlyKeys = new Set<string>();

  if (act === 'tint') {
    const rawColor = stringOption(options, 'color');
    if (!rawColor || !HEX_COLOR_RE.test(rawColor)) {
      throw new ConsoleError('参数 --color 必须是 6 位十六进制颜色，例如 #ff6a00。');
    }
    const hex = rawColor.startsWith('#') ? rawColor.toLowerCase() : '#' + rawColor.toLowerCase();
    const strength = numberOption(options, 'strength') ?? 0.85;
    if (strength < 0 || strength > 1) {
      throw new ConsoleError('参数 --strength 必须在 0 到 1 之间。');
    }
    const targetIndices = resolveLayerListOption(summaries, readLayerListArg(options), true);
    const targetSet = new Set(targetIndices);
    const tintRgb = hexToRgb(hex);
    applyGlobalAdjustments(doc, { tintRgb, tintStrength: strength, targetIndices: targetSet });

    const { shaders } = inspectBundleResources(bundle, summaries);
    const tintedShaders: string[] = [];
    const skippedSharedShaders: string[] = [];
    for (const sh of shaders) {
      const touchesTarget = sh.usedByLayers.some((u) => targetSet.has(u.index));
      if (!touchesTarget) continue;
      const touchesOutside = sh.usedByLayers.some((u) => !targetSet.has(u.index));
      if (touchesOutside && !force) {
        skippedSharedShaders.push(sh.path);
        continue;
      }
      const prev = readEditableBytes(sh.path);
      const updated = applyShaderAlbedoTint(prev.toString('utf8'), tintRgb, strength);
      nextFiles.set(sh.path, Buffer.from(updated, 'utf8'));
      changedKeys.add(sh.path);
      tintedShaders.push(sh.path);
    }

    nextFiles.set(bundle.entry, Buffer.from(serializeCascadeDoc(doc), 'utf8'));
    changedKeys.add(bundle.entry);
    const saved = persistBundle(
      root,
      effectRel,
      bundle.entry,
      nextFiles,
      changedKeys,
      createOnlyKeys,
      estimateEffectDuration(doc),
      writeMode,
      force
    );
    return {
      ok: true,
      action: 'tint',
      sourceEffect: effectRel,
      color: hex,
      strength,
      targetLayers: targetIndices,
      tintedShaders,
      skippedSharedShaders,
      saved,
    };
  }

  if (act === 'scale') {
    const sizeScale = numberOption(options, 'size');
    const durationScale = numberOption(options, 'duration');
    const velocityScale = numberOption(options, 'velocity');
    if (sizeScale === undefined && durationScale === undefined && velocityScale === undefined) {
      throw new ConsoleError('请至少提供 --size、--duration 或 --velocity 之一。');
    }
    for (const [label, val] of [
      ['--size', sizeScale],
      ['--duration', durationScale],
      ['--velocity', velocityScale],
    ] as const) {
      if (val !== undefined && (val <= 0.05 || val > 20)) {
        throw new ConsoleError(`参数 ${label} 超出安全范围 (0.05, 20]：${val}`);
      }
    }
    const targetIndices = resolveLayerListOption(summaries, readLayerListArg(options), true);
    const targetSet = new Set(targetIndices);
    applyGlobalAdjustments(doc, {
      ...(sizeScale !== undefined ? { sizeFactor: sizeScale } : {}),
      ...(durationScale !== undefined ? { durationFactor: durationScale } : {}),
      targetIndices: targetSet,
    });
    if (velocityScale !== undefined && velocityScale !== 1) {
      for (const idx of targetIndices) {
        scaleEmitterVelocity(doc, idx, velocityScale);
      }
    }
    nextFiles.set(bundle.entry, Buffer.from(serializeCascadeDoc(doc), 'utf8'));
    changedKeys.add(bundle.entry);
    const saved = persistBundle(
      root,
      effectRel,
      bundle.entry,
      nextFiles,
      changedKeys,
      createOnlyKeys,
      estimateEffectDuration(doc),
      writeMode,
      force
    );
    return {
      ok: true,
      action: 'scale',
      sourceEffect: effectRel,
      sizeScale: sizeScale ?? null,
      durationScale: durationScale ?? null,
      velocityScale: velocityScale ?? null,
      targetLayers: targetIndices,
      saved,
    };
  }

  if (act === 'swap-texture') {
    const slotQuery = stringOption(options, 'slot');
    const fileRaw = stringOption(options, 'file');
    if (!slotQuery) {
      throw new ConsoleError('缺少必填参数 --slot <贴图文件名或包内路径>，可先用 inspect 查看。');
    }
    if (!fileRaw) {
      throw new ConsoleError('缺少必填参数 --file <本地图片文件路径>。');
    }
    const { textureSlots } = inspectBundleResources(bundle, summaries);
    const normalizedQuery = path.posix.normalize(slotQuery.replace(/\\/g, '/'));
    const exactMatch = textureSlots.find(
      (s) => s.path === normalizedQuery || 'assets/' + s.path === normalizedQuery
    );
    let targetSlot = exactMatch;
    if (!targetSlot) {
      const byBase = textureSlots.filter(
        (s) =>
          path.posix.basename(s.path).toLowerCase() ===
          path.posix.basename(normalizedQuery).toLowerCase()
      );
      if (byBase.length === 1) {
        targetSlot = byBase[0];
      } else if (byBase.length > 1) {
        throw new ConsoleError(
          `贴图名 "${slotQuery}" 命中多个路径（${byBase.map((b) => b.path).join(', ')}），请传完整包内路径。`
        );
      }
    }
    if (!targetSlot) {
      const available = textureSlots.map((s) => path.posix.basename(s.path)).join(', ') || '无';
      throw new ConsoleError(`未在粒子包中找到贴图槽 "${slotQuery}"（可用贴图：${available}）。`);
    }

    const inputAbs = path.resolve(fileRaw);
    let inputStat: fs.Stats;
    try {
      inputStat = fs.statSync(inputAbs);
    } catch {
      throw new ConsoleError(`替换图片不存在：${inputAbs}`);
    }
    if (!inputStat.isFile()) {
      throw new ConsoleError(`替换图片不是普通文件：${inputAbs}`);
    }
    if (inputStat.size === 0 || inputStat.size > MAX_TEXTURE_BYTES) {
      throw new ConsoleError(`替换图片大小非法（需在 1 B ~ 20 MiB 之间）：${inputStat.size} B`);
    }
    const inputExt = normalizeExt(path.extname(inputAbs));
    const slotExt = normalizeExt(targetSlot.ext);
    if (!ALLOWED_TEXTURE_EXT.has(inputExt)) {
      throw new ConsoleError(`不支持的图片格式：${inputExt || '无扩展名'}`);
    }
    if (inputExt !== slotExt) {
      throw new ConsoleError(
        `图片格式不匹配：目标贴图槽为 ${targetSlot.ext}，输入文件为 ${path.extname(inputAbs)}，请提供同格式图片以避免 UrhoX 加载异常。`
      );
    }

    const rawBytes = fs.readFileSync(inputAbs);
    validateImageSignature(inputExt, rawBytes);
    let finalBytes: Buffer = rawBytes;
    let premultiplied = false;
    let dimensions: { width: number; height: number } | null = null;
    if (inputExt === '.png') {
      if (booleanOption(options, 'no_premultiply')) {
        const parsed = PNG.sync.read(rawBytes);
        dimensions = { width: parsed.width, height: parsed.height };
      } else {
        const res = premultiplyPngAlpha(rawBytes);
        finalBytes = res.buffer;
        premultiplied = res.premultiplied;
        dimensions = { width: res.width, height: res.height };
      }
    }

    nextFiles.set(targetSlot.path, finalBytes);
    changedKeys.add(targetSlot.path);
    const saved = persistBundle(
      root,
      effectRel,
      bundle.entry,
      nextFiles,
      changedKeys,
      createOnlyKeys,
      estimateEffectDuration(doc),
      writeMode,
      force
    );
    return {
      ok: true,
      action: 'swap-texture',
      sourceEffect: effectRel,
      slot: targetSlot.path,
      usedByLayers: targetSlot.usedByLayers,
      inputFile: inputAbs,
      bytes: finalBytes.length,
      premultipliedAlpha: premultiplied,
      ...(dimensions ? { dimensions } : {}),
      saved,
    };
  }

  if (act === 'blend') {
    const modeRaw = (stringOption(options, 'mode') || '').toLowerCase();
    const targetMode =
      modeRaw === 'add' || modeRaw === 'blend_add'
        ? 'blend_add'
        : modeRaw === 'mix' || modeRaw === 'blend_mix'
          ? 'blend_mix'
          : null;
    if (!targetMode) {
      throw new ConsoleError('参数 --mode 必须是 add（叠加发光）或 mix（标准透明）。');
    }
    const shaderOpt = stringOption(options, 'shader');
    const layerOpt = stringOption(options, 'layer');
    if ((shaderOpt && layerOpt) || (!shaderOpt && !layerOpt)) {
      throw new ConsoleError(
        '请使用 --layer <索引或名称> 或 --shader <Shader 路径> 指定目标（二选一）。'
      );
    }
    const { layers, shaders } = inspectBundleResources(bundle, summaries);
    let shaderInfo: ParticleShaderSlotInfo | undefined;
    if (shaderOpt) {
      const normalized = path.posix.normalize(shaderOpt.replace(/\\/g, '/'));
      shaderInfo =
        shaders.find((s) => s.path === normalized || 'assets/' + s.path === normalized) ||
        (() => {
          const byBase = shaders.filter(
            (s) =>
              path.posix.basename(s.path).toLowerCase() ===
              path.posix.basename(normalized).toLowerCase()
          );
          if (byBase.length === 1) return byBase[0];
          if (byBase.length > 1) {
            throw new ConsoleError(
              `Shader 名称 "${shaderOpt}" 命中多个文件（${byBase.map((s) => s.path).join(', ')}），请传完整包内路径。`
            );
          }
          return undefined;
        })();
      if (!shaderInfo) {
        throw new ConsoleError(`未找到 Shader "${shaderOpt}"。`);
      }
    } else if (layerOpt) {
      const layer = resolveLayerSelector(summaries, layerOpt);
      const inspected = layers.find((l) => l.index === layer.index);
      if (!inspected?.shader) {
        throw new ConsoleError(`图层 [${layer.index}] ${layer.name} 未绑定可编辑的 .shader 文件。`);
      }
      shaderInfo = shaders.find((s) => s.path === inspected.shader);
      if (shaderInfo && shaderInfo.usedByLayers.length > 1 && !force) {
        const otherNames = shaderInfo.usedByLayers
          .filter((u) => u.index !== layer.index)
          .map((u) => `[${u.index}] ${u.name}`)
          .join(', ');
        throw new ConsoleError(
          `图层 [${layer.index}] ${layer.name} 与其他图层（${otherNames}）共用 Shader ${shaderInfo.path}。如确认同时修改所有共用层，请改用 --shader ${path.posix.basename(shaderInfo.path)} 或追加 --force。`,
          409
        );
      }
    }
    if (!shaderInfo) {
      throw new ConsoleError('未解析到目标 Shader。');
    }
    const prevBuf = readEditableBytes(shaderInfo.path);
    const updatedShader = toggleShaderBlendMode(prevBuf.toString('utf8'), targetMode);
    nextFiles.set(shaderInfo.path, Buffer.from(updatedShader, 'utf8'));
    changedKeys.add(shaderInfo.path);
    const saved = persistBundle(
      root,
      effectRel,
      bundle.entry,
      nextFiles,
      changedKeys,
      createOnlyKeys,
      estimateEffectDuration(doc),
      writeMode,
      force
    );
    return {
      ok: true,
      action: 'blend',
      sourceEffect: effectRel,
      shader: shaderInfo.path,
      previousMode: shaderInfo.blendMode,
      mode: targetMode,
      affectedLayers: shaderInfo.usedByLayers,
      saved,
    };
  }

  if (act === 'layer') {
    const op = (stringOption(options, 'op') || '').toLowerCase();
    const layerOpt = stringOption(options, 'layer');
    if (!op) {
      throw new ConsoleError(
        '缺少参数 --op（支持 toggle|enable|disable|rename|duplicate|delete|reorder）。'
      );
    }
    if (!layerOpt) {
      throw new ConsoleError('缺少参数 --layer <索引或名称>。');
    }
    if (op !== 'rename' && options.name !== undefined) {
      throw new ConsoleError(`layer --op ${op} 不支持 --name 参数。`);
    }
    if (op !== 'reorder' && options.to !== undefined) {
      throw new ConsoleError(`layer --op ${op} 不支持 --to 参数。`);
    }
    const target = resolveLayerSelector(summaries, layerOpt);
    let detail: Record<string, unknown> = { index: target.index, name: target.name };

    if (op === 'toggle') {
      setEmitterEnabled(doc, target.index, !target.enabled);
      detail = { ...detail, enabled: !target.enabled };
    } else if (op === 'enable') {
      setEmitterEnabled(doc, target.index, true);
      detail = { ...detail, enabled: true };
    } else if (op === 'disable') {
      setEmitterEnabled(doc, target.index, false);
      detail = { ...detail, enabled: false };
    } else if (op === 'rename') {
      const nextName = stringOption(options, 'name');
      if (!nextName) throw new ConsoleError('重命名需要提供 --name <新图层名>。');
      renameEmitter(doc, target.index, nextName);
      detail = { ...detail, previousName: target.name, name: nextName };
    } else if (op === 'duplicate') {
      const nextIdx = duplicateEmitter(doc, target.index);
      const nextSummary = summarizeEmitters(doc)[nextIdx];
      detail = { ...detail, duplicatedIndex: nextIdx, duplicatedName: nextSummary?.name };
    } else if (op === 'delete') {
      if (summaries.length <= 1) {
        throw new ConsoleError('粒子文件至少需要保留 1 个 Emitter 图层，无法删除最后一个图层。');
      }
      const deleted = deleteEmitter(doc, target.index);
      if (!deleted) {
        throw new ConsoleError(`删除图层 [${target.index}] 失败。`);
      }
      detail = { ...detail, deleted: true, remainingLayers: summarizeEmitters(doc).length };
    } else if (op === 'reorder') {
      const toRaw = numberOption(options, 'to');
      if (toRaw === undefined || !Number.isInteger(toRaw)) {
        throw new ConsoleError('调整顺序需要提供整数参数 --to <目标索引>。');
      }
      if (toRaw < 0 || toRaw >= summaries.length) {
        throw new ConsoleError(
          `目标位置 --to ${toRaw} 越界（有效范围 0..${summaries.length - 1}）。`
        );
      }
      const finalIndex = reorderEmitter(doc, target.index, toRaw);
      detail = { ...detail, fromIndex: target.index, toIndex: finalIndex };
    } else {
      throw new ConsoleError(
        `不支持的图层操作 --op ${op}（支持 toggle|enable|disable|rename|duplicate|delete|reorder）。`
      );
    }

    nextFiles.set(bundle.entry, Buffer.from(serializeCascadeDoc(doc), 'utf8'));
    changedKeys.add(bundle.entry);
    const saved = persistBundle(
      root,
      effectRel,
      bundle.entry,
      nextFiles,
      changedKeys,
      createOnlyKeys,
      estimateEffectDuration(doc),
      writeMode,
      force
    );
    return {
      ok: true,
      action: 'layer',
      op,
      sourceEffect: effectRel,
      ...detail,
      saved,
    };
  }

  if (act === 'merge') {
    const fromRaw = stringOption(options, 'from');
    if (!fromRaw) {
      throw new ConsoleError('缺少参数 --from assets/particle/.../Source.effect。');
    }
    const fromRel = normalizeRelativePath(fromRaw);
    const sourceBundle = projectParticleBundle(root, fromRel);
    const sourceEntryBuf = sourceBundle.files.get(sourceBundle.entry);
    if (!sourceEntryBuf) {
      throw new ConsoleError(`来源粒子包缺少入口文件：${sourceBundle.entry}`);
    }
    const sourceDoc = parseCascadeDoc(sourceEntryBuf.toString('utf8'));
    const sourceSummaries = summarizeEmitters(sourceDoc);
    const sourceIndices = resolveLayerListOption(sourceSummaries, readLayerListArg(options), false);
    const defaultPrefix =
      path.posix
        .basename(sourceBundle.entry, '.effect')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 24) || 'merged';
    const prefix = stringOption(options, 'prefix') || defaultPrefix;

    const targetMap = new Map<string, Uint8Array>(
      Array.from(nextFiles.entries(), ([k, v]) => [k, new Uint8Array(v)])
    );
    const sourceMap = new Map<string, Uint8Array>(
      Array.from(sourceBundle.files.entries(), ([k, v]) => [k, new Uint8Array(v)])
    );

    const entryDir = path.posix.dirname(bundle.entry);
    const assetsReal = resolveExisting(root, 'assets');
    const merged = mergeEmittersFromBundle({
      targetDoc: doc,
      targetFiles: targetMap,
      sourceXml: sourceEntryBuf.toString('utf8'),
      sourceFiles: sourceMap,
      sourceEntryPath: sourceBundle.entry,
      emitterIndices: sourceIndices,
      prefix,
      ...(entryDir && entryDir !== '.' ? { targetBaseDir: entryDir } : {}),
      ...(writeMode.mode === 'overwrite'
        ? {
            isPrefixTaken: (candidateDestPrefix: string) => {
              const abs = path.resolve(assetsReal, candidateDestPrefix);
              return Boolean(fs.lstatSync(abs, { throwIfNoEntry: false }));
            },
          }
        : {}),
    });
    for (const copiedPath of merged.copiedFiles) {
      const copiedBytes = targetMap.get(copiedPath);
      if (copiedBytes) {
        nextFiles.set(copiedPath, Buffer.from(copiedBytes));
        changedKeys.add(copiedPath);
        createOnlyKeys.add(copiedPath);
      }
    }
    nextFiles.set(bundle.entry, Buffer.from(serializeCascadeDoc(doc), 'utf8'));
    changedKeys.add(bundle.entry);
    const saved = persistBundle(
      root,
      effectRel,
      bundle.entry,
      nextFiles,
      changedKeys,
      createOnlyKeys,
      estimateEffectDuration(doc),
      writeMode,
      force
    );
    return {
      ok: true,
      action: 'merge',
      sourceEffect: effectRel,
      mergedFrom: fromRel,
      mergedLayerIndices: sourceIndices,
      addedEmitterCount: merged.addedCount,
      addedFileCount: merged.copiedFiles.length,
      totalLayers: summarizeEmitters(doc).length,
      saved,
    };
  }

  throw new ConsoleError(
    `未知 particle 子命令：${act || '(空)'}。支持：list, inspect, tint, scale, swap-texture, blend, layer, merge。`
  );
}

function formatHumanResult(result: Record<string, unknown>): string {
  const action = String(result.action || '');
  if (action === 'list') {
    const effects = (result.effects as string[]) || [];
    if (effects.length === 0) return '项目中暂无 .effect 粒子文件。';
    const header = `项目共找到 ${effects.length} 个粒子${result.truncated ? '（列表已截断）' : ''}：`;
    return [header, ...effects.map((e) => `  - ${e}`)].join('\n');
  }
  if (action === 'inspect') {
    const r = result as unknown as ParticleInspectResult;
    const lines = [
      `粒子：${r.effect}（时长 ${r.duration.toFixed(2)} s · ${r.layers.length} 个图层 · ${r.fileCount} 个文件）`,
      '图层列表：',
      ...r.layers.map(
        (l) =>
          `  [${l.index}] ${l.name} (${l.kind}${l.enabled ? '' : ', 已隐藏'}, ${l.duration.toFixed(2)}s${l.shader ? `, ${path.posix.basename(l.shader)}:${l.blendMode}` : ''})`
      ),
      '贴图资源槽：',
      ...(r.textureSlots.length > 0
        ? r.textureSlots.map(
            (s) =>
              `  - ${s.path} (${s.bytes} B, 被 ${s.usedByLayers.length} 层引用: ${s.usedByLayers.map((u) => `[${u.index}]${u.name}`).join(', ') || '未引用'})`
          )
        : ['  （无贴图资源）']),
    ];
    return lines.join('\n');
  }
  const saved = result.saved as { path?: string; count?: number; mode?: string } | undefined;
  const target = saved?.path
    ? ` → ${saved.path}（${saved.mode === 'save-as' ? '另存为新粒子' : '原地覆盖'}，${saved.count ?? 0} 个文件）`
    : '';
  return `[particle ${action}] 完成${target}`;
}

export async function runParticleCli(
  action: string | undefined,
  options: CliOptions,
  positionals: string[] = []
): Promise<void> {
  if (
    !action ||
    action === 'help' ||
    booleanOption(options, 'help') ||
    booleanOption(options, 'h')
  ) {
    printParticleHelp();
    return;
  }
  const result = await executeParticleCli(action, options, positionals);
  if (booleanOption(options, 'json')) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    process.stdout.write(formatHumanResult(result) + '\n');
  }
}
