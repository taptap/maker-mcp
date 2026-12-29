import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import yauzl from 'yauzl';
import { getMakerHome } from '../storage.js';
import {
  isReadOnlyAssetPath,
  loadReadOnlyPrefixes,
  normalizeRelativePath,
  resolveExisting,
  validateEntryName,
} from '../console/projectAssets.js';
import {
  checkParticleSlug,
  importParticle,
  type ParticleBundle,
} from '../console/particleFiles.js';
import { ConsoleError } from '../console/types.js';
import { parseCascadeDoc, summarizeEmitters } from './cascadeXml.js';

export const MAX_SCENE_BYTES = 24 * 1024 * 1024;
const MAX_ZIP_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_FILES = 500;
const MAX_ZIP_FILE_BYTES = 50 * 1024 * 1024;
const DRAFT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const ALLOWED_IMPORT_EXT =
  /\.(json|lua|xml|png|jpe?g|webp|dds|ktx|tga|obj|mtl|material|effect|shader|shaderinc|txt|md)$/i;

export interface ParticleEditorDraftMeta {
  id: string;
  name: string;
  updatedAt: number;
}

export interface ParticleEditorWorkingCopy {
  rev: number;
  scene: Record<string, unknown> | null;
  persisted: boolean;
}

export interface ProjectEditorEffectEntry {
  slug: string;
  name: string;
  scenePath: string;
  updatedAt: number;
}

interface ScopeChannel {
  rev: number;
  clients: Set<http.ServerResponse>;
}

const channels = new Map<string, ScopeChannel>();

function getChannel(scopeKey: string): ScopeChannel {
  let channel = channels.get(scopeKey);
  if (!channel) {
    channel = { rev: 1, clients: new Set() };
    channels.set(scopeKey, channel);
  }
  return channel;
}

export function resolveParticleEditorDataDir(projectRoot?: string): string {
  if (projectRoot) {
    const realRoot = fs.realpathSync.native(projectRoot);
    return path.join(realRoot, '.maker', 'particle-editor');
  }
  return path.join(getMakerHome(), 'particle-editor');
}

function writeAtomic(filename: string, content: string): void {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temp = `${filename}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, filename);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function validateSceneObject(scene: unknown): {
  value: Record<string, unknown>;
  serialized: string;
} {
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) {
    throw new ConsoleError('组合场景数据格式无效。');
  }
  const value = scene as Record<string, unknown>;
  if (!Array.isArray(value.clips)) {
    throw new ConsoleError('组合场景缺少有效的 clips 轨道数组。');
  }
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_SCENE_BYTES) {
    throw new ConsoleError('组合数据超过 24 MiB 上限。', 413);
  }
  return { value, serialized };
}

function normalizeDraftName(raw: unknown): string {
  if (typeof raw !== 'string') throw new ConsoleError('草稿名称不能为空。');
  const trimmed = raw.trim().slice(0, 80);
  if (!trimmed) throw new ConsoleError('草稿名称不能为空。');
  return trimmed;
}

function sceneFilePath(dataDir: string): string {
  return path.join(dataDir, 'scene.json');
}

function draftsDirPath(dataDir: string): string {
  return path.join(dataDir, 'drafts');
}

function draftFilePath(dataDir: string, id: string): string {
  if (!DRAFT_ID_RE.test(id)) throw new ConsoleError('草稿 ID 无效。');
  return path.join(draftsDirPath(dataDir), `${id}.json`);
}

export function getWorkingScene(scopeKey: string, dataDir: string): ParticleEditorWorkingCopy {
  const channel = getChannel(scopeKey);
  const file = sceneFilePath(dataDir);
  if (!fs.existsSync(file)) {
    return { rev: channel.rev, scene: null, persisted: false };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { rev: channel.rev, scene: parsed as Record<string, unknown>, persisted: true };
    }
  } catch {
    /* Fall through to unpersisted state when the local working copy is unreadable. */
  }
  return { rev: channel.rev, scene: null, persisted: false };
}

export function saveWorkingScene(
  scopeKey: string,
  dataDir: string,
  sceneInput: unknown,
  source: 'ui' | 'cli' = 'ui',
  hint: Record<string, unknown> = {}
): { rev: number; scene: Record<string, unknown> } {
  const { value, serialized } = validateSceneObject(sceneInput);
  writeAtomic(sceneFilePath(dataDir), serialized);
  const channel = getChannel(scopeKey);
  channel.rev += 1;
  const payload = `data: ${JSON.stringify({ rev: channel.rev, source, scene: value, persisted: true, hint })}\n\n`;
  for (const client of channel.clients) {
    try {
      client.write(payload);
    } catch {
      channel.clients.delete(client);
    }
  }
  return { rev: channel.rev, scene: value };
}

export function subscribeParticleEditorEvents(
  scopeKey: string,
  dataDir: string,
  request: http.IncomingMessage,
  response: http.ServerResponse
): void {
  const channel = getChannel(scopeKey);
  const current = getWorkingScene(scopeKey, dataDir);
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  response.write(
    `data: ${JSON.stringify({
      rev: current.rev,
      source: 'init',
      scene: current.scene,
      persisted: current.persisted,
    })}\n\n`
  );
  channel.clients.add(response);
  request.on('close', () => {
    channel.clients.delete(response);
  });
}

export function closeAllParticleEditorEvents(): void {
  for (const channel of channels.values()) {
    for (const client of channel.clients) {
      try {
        client.end();
      } catch {
        /* ignore */
      }
    }
    channel.clients.clear();
  }
}

export function listDrafts(dataDir: string): ParticleEditorDraftMeta[] {
  const dir = draftsDirPath(dataDir);
  if (!fs.existsSync(dir)) return [];
  const results: ParticleEditorDraftMeta[] = [];
  for (const filename of fs.readdirSync(dir)) {
    if (!filename.endsWith('.json')) continue;
    const id = filename.slice(0, -5);
    if (!DRAFT_ID_RE.test(id)) continue;
    const full = path.join(dir, filename);
    let fd: number | undefined;
    try {
      fd = fs.openSync(full, 'r');
      const prefix = Buffer.alloc(1024);
      const read = fs.readSync(fd, prefix, 0, prefix.length, 0);
      const newline = prefix.subarray(0, read).indexOf(10);
      if (newline < 0) throw new Error('missing metadata line');
      const meta = JSON.parse(prefix.toString('utf8', 0, newline)) as {
        name?: unknown;
        updatedAt?: unknown;
      };
      results.push({
        id,
        name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : '未命名草稿',
        updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
      });
    } catch {
      results.push({ id, name: '损坏的草稿', updatedAt: 0 });
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return results.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function readDraft(
  dataDir: string,
  id: string
): ParticleEditorDraftMeta & { scene: Record<string, unknown> } {
  const file = draftFilePath(dataDir, id);
  if (!fs.existsSync(file)) throw new ConsoleError('草稿不存在。', 404);
  const raw = fs.readFileSync(file, 'utf8');
  const newline = raw.indexOf('\n');
  if (newline < 0) throw new ConsoleError('草稿格式损坏。', 500);
  let meta: { name?: unknown; updatedAt?: unknown };
  let scene: unknown;
  try {
    meta = JSON.parse(raw.slice(0, newline));
    scene = JSON.parse(raw.slice(newline + 1));
  } catch {
    throw new ConsoleError('草稿内容解析失败。', 500);
  }
  const { value } = validateSceneObject(scene);
  return {
    id,
    name: typeof meta.name === 'string' && meta.name.trim() ? meta.name : '未命名草稿',
    updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : 0,
    scene: value,
  };
}

export function saveDraft(
  dataDir: string,
  id: string | undefined,
  rawName: unknown,
  sceneInput: unknown
): ParticleEditorDraftMeta {
  const draftId = id ?? randomUUID();
  const file = draftFilePath(dataDir, draftId);
  if (id && !fs.existsSync(file)) throw new ConsoleError('草稿不存在。', 404);
  const name = normalizeDraftName(rawName);
  const { serialized } = validateSceneObject(sceneInput);
  const updatedAt = Date.now();
  const content = `${JSON.stringify({ name, updatedAt })}\n${serialized}`;
  writeAtomic(file, content);
  return { id: draftId, name, updatedAt };
}

export function renameDraft(
  dataDir: string,
  id: string,
  rawName: unknown
): ParticleEditorDraftMeta {
  const existing = readDraft(dataDir, id);
  return saveDraft(dataDir, id, rawName, existing.scene);
}

export function deleteDraft(dataDir: string, id: string): { deleted: true } {
  const file = draftFilePath(dataDir, id);
  if (!fs.existsSync(file)) throw new ConsoleError('草稿不存在。', 404);
  fs.rmSync(file, { force: true });
  return { deleted: true };
}

function isValidImportEntryName(name: string): boolean {
  try {
    return (
      ALLOWED_IMPORT_EXT.test(name) &&
      normalizeRelativePath(name)
        .split('/')
        .every(
          (part) =>
            !part.startsWith('.') &&
            validateEntryName(part) === part &&
            !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
        )
    );
  } catch (error) {
    if (error instanceof ConsoleError) return false;
    throw error;
  }
}

export async function importParticleEditorZip(
  projectRoot: string,
  rawSlug: unknown,
  zipBytes: Buffer
): Promise<{ path: string; count: number; scenePath?: string }> {
  if (typeof rawSlug !== 'string' || !SLUG_RE.test(rawSlug)) {
    throw new ConsoleError('导入目录名仅支持英文、数字、点、下划线和连字符。');
  }
  const slug = rawSlug;
  if (zipBytes.length === 0 || zipBytes.length > MAX_ZIP_BYTES) {
    throw new ConsoleError('导入包为空或体积超过 64 MiB。', 413);
  }

  const root = fs.realpathSync.native(projectRoot);
  const readOnly = loadReadOnlyPrefixes(root);
  if (isReadOnlyAssetPath('assets/effects/' + slug, readOnly)) {
    throw new ConsoleError('目标目录属于只读资源路径，禁止写入。', 403);
  }

  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  const zip = await yauzl.fromBufferPromise(zipBytes, {
    lazyEntries: true,
    strictFileNames: true,
    validateEntrySizes: true,
  });
  let total = 0;
  try {
    for await (const item of zip.eachEntry()) {
      const name = item.fileName;
      if (name.endsWith('/')) continue;
      const mode = (item.externalFileAttributes >>> 16) & 0xf000;
      const normalized = normalizeRelativePath(name);
      const key = normalized.normalize().toLowerCase();
      if (
        !isValidImportEntryName(normalized) ||
        seen.has(key) ||
        (mode && mode !== 0x8000) ||
        item.generalPurposeBitFlag & 1
      ) {
        throw new ConsoleError('导入包包含非法文件、重复路径或符号链接。');
      }
      seen.add(key);
      total += item.uncompressedSize;
      if (
        files.size >= MAX_ZIP_FILES ||
        total > MAX_ZIP_BYTES ||
        item.uncompressedSize > MAX_ZIP_FILE_BYTES
      ) {
        throw new ConsoleError('导入包文件数量或体积超限。', 413);
      }
      const chunks: Buffer[] = [];
      for await (const chunk of await zip.openReadStreamPromise(item)) {
        chunks.push(chunk);
      }
      files.set(normalized, Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }

  if (files.size === 0) throw new ConsoleError('导入包内没有可写入的文件。');

  const baseDir = path.join(root, 'assets', 'effects');
  fs.mkdirSync(baseDir, { recursive: true });
  const realBase = resolveExisting(root, 'assets/effects');
  const dest = path.join(realBase, slug);
  if (fs.lstatSync(dest, { throwIfNoEntry: false }) || fs.existsSync(dest + '.meta')) {
    throw new ConsoleError('该目录已存在，请修改目录名后再导入。', 409);
  }

  const staging = path.join(realBase, `.import-${randomUUID()}`);
  fs.mkdirSync(staging, { mode: 0o700 });
  try {
    for (const [rel, data] of files) {
      const target = path.join(staging, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data, { flag: 'wx' });
    }
    if (fs.lstatSync(dest, { throwIfNoEntry: false }) || fs.existsSync(dest + '.meta')) {
      throw new ConsoleError('该目录已存在，请修改目录名后再导入。', 409);
    }
    fs.renameSync(staging, dest);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }

  const targetRel = `assets/effects/${slug}`;
  return {
    path: targetRel,
    count: files.size,
    scenePath: files.has('scene.json') ? `${targetRel}/scene.json` : undefined,
  };
}

export function listProjectEditorEffects(projectRoot: string): ProjectEditorEffectEntry[] {
  const root = fs.realpathSync.native(projectRoot);
  const out: ProjectEditorEffectEntry[] = [];

  const scanDir = (relBase: string, fileName: string) => {
    const dir = path.join(root, ...relBase.split('/'));
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
    const realBase = resolveExisting(root, relBase);
    for (const entry of fs.readdirSync(realBase, { withFileTypes: true }).slice(0, 200)) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const sceneFile = path.join(realBase, entry.name, fileName);
      const stat = fs.lstatSync(sceneFile, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.isSymbolicLink()) continue;
      let name = entry.name;
      try {
        const parsed = JSON.parse(fs.readFileSync(sceneFile, 'utf8')) as { name?: unknown };
        if (typeof parsed.name === 'string' && parsed.name.trim()) name = parsed.name.trim();
      } catch {
        /* Use directory slug when scene file cannot be parsed. */
      }
      out.push({
        slug: entry.name,
        name,
        scenePath: `${relBase}/${entry.name}/${fileName}`,
        updatedAt: Math.round(stat.mtimeMs),
      });
    }
  };

  scanDir('assets/particle', 'studio_scene.json');
  scanDir('assets/effects', 'scene.json');
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function readProjectEditorScene(
  projectRoot: string,
  rawScenePath: string
): Record<string, unknown> {
  const root = fs.realpathSync.native(projectRoot);
  const rel = normalizeRelativePath(rawScenePath);
  const isLegacyEffectScene = rel.startsWith('assets/effects/') && rel.endsWith('/scene.json');
  const isParticleStudioScene =
    rel.startsWith('assets/particle/') && rel.endsWith('/studio_scene.json');
  if (!isLegacyEffectScene && !isParticleStudioScene) {
    throw new ConsoleError('请选择项目特效组合场景文件。');
  }
  const file = resolveExisting(root, rel);
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > MAX_SCENE_BYTES) {
    throw new ConsoleError('特效组合文件不可读取或超过体积限制。');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new ConsoleError('特效组合 scene.json 解析失败。');
  }
  return validateSceneObject(parsed).value;
}

const ALLOWED_EFFECT_BUNDLE_EXT =
  /\.(effect|material|shader|shaderinc|mdl|xml|png|jpe?g|webp|dds|ktx|tga)$/i;

function isValidEffectBundlePath(name: string): boolean {
  try {
    return (
      ALLOWED_EFFECT_BUNDLE_EXT.test(name) &&
      normalizeRelativePath(name)
        .split('/')
        .every(
          (part) =>
            !part.startsWith('.') &&
            validateEntryName(part) === part &&
            !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
        )
    );
  } catch (error) {
    if (error instanceof ConsoleError) return false;
    throw error;
  }
}

function stripCommonEffectPrefix(
  entry: string,
  fileMap: Map<string, Buffer>
): { entry: string; files: Map<string, Buffer> } {
  const slash = entry.lastIndexOf('/');
  if (slash <= 0) return { entry, files: fileMap };
  const prefix = entry.slice(0, slash + 1);
  for (const key of fileMap.keys()) {
    if (!key.startsWith(prefix)) return { entry, files: fileMap };
  }
  const stripped = new Map<string, Buffer>();
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const refRe = new RegExp(`(["'])${escaped}([^"']+)\\1`, 'g');
  for (const [rel, data] of fileMap) {
    const nextRel = rel.slice(prefix.length);
    if (/\.(effect|material|shader|shaderinc)$/i.test(nextRel)) {
      const text = data.toString('utf8').replace(refRe, '$1$2$1');
      stripped.set(nextRel, Buffer.from(text, 'utf8'));
    } else {
      stripped.set(nextRel, data);
    }
  }
  return { entry: entry.slice(prefix.length), files: stripped };
}

export function saveEditedParticleEffect(
  projectRoot: string,
  input: {
    mode: 'save-as' | 'overwrite';
    slug?: unknown;
    targetPath?: unknown;
    entry: unknown;
    duration?: unknown;
    files: unknown;
    studioScene?: unknown;
    createOnlyPaths?: string[];
  }
): { path: string; count: number; mode: 'save-as' | 'overwrite'; scenePath?: string } {
  if (typeof input.entry !== 'string' || !/\.effect$/i.test(input.entry)) {
    throw new ConsoleError('缺少合法的 .effect 入口文件。');
  }
  const entry = normalizeRelativePath(input.entry);
  if (!isValidEffectBundlePath(entry)) {
    throw new ConsoleError('粒子入口路径不合法。');
  }
  if (
    !Array.isArray(input.files) ||
    input.files.length === 0 ||
    input.files.length > MAX_ZIP_FILES
  ) {
    throw new ConsoleError('粒子文件列表为空或超出数量限制。');
  }

  const fileMap = new Map<string, Buffer>();
  const seen = new Set<string>();
  let total = 0;
  for (const item of input.files) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ConsoleError('粒子文件项格式无效。');
    }
    const rec = item as { path?: unknown; data?: unknown };
    if (typeof rec.path !== 'string' || typeof rec.data !== 'string') {
      throw new ConsoleError('粒子文件项缺少 path 或 data。');
    }
    const rel = normalizeRelativePath(rec.path);
    const key = rel.normalize().toLowerCase();
    if (!isValidEffectBundlePath(rel) || seen.has(key)) {
      throw new ConsoleError(`粒子文件非法或重复：${rec.path}`);
    }
    seen.add(key);
    const bytes = Buffer.from(rec.data, 'base64');
    total += bytes.length;
    if (bytes.length > MAX_ZIP_FILE_BYTES || total > MAX_ZIP_BYTES) {
      throw new ConsoleError('粒子资源体积超过限制。', 413);
    }
    fileMap.set(rel, bytes);
  }
  const validateEffectXml = (xmlBytes: Buffer): void => {
    let parsedEntry;
    try {
      parsedEntry = parseCascadeDoc(xmlBytes.toString('utf8'));
    } catch (err) {
      throw new ConsoleError(`粒子入口 XML 格式无效：${(err as Error).message}`, 400);
    }
    if (summarizeEmitters(parsedEntry).length === 0) {
      throw new ConsoleError('粒子文件至少需要保留 1 个 Emitter 图层，无法保存空粒子。', 400);
    }
  };

  const root = fs.realpathSync.native(projectRoot);
  const duration =
    typeof input.duration === 'number' && Number.isFinite(input.duration) && input.duration > 0
      ? input.duration
      : 0;

  if (input.mode === 'save-as') {
    const entryBytes = fileMap.get(entry);
    if (!entryBytes) {
      throw new ConsoleError('文件列表中缺少指定的 .effect 入口。');
    }
    validateEffectXml(entryBytes);
    checkParticleSlug(input.slug);
    const normalized = stripCommonEffectPrefix(entry, fileMap);
    const bundle: ParticleBundle = {
      entry: normalized.entry,
      files: normalized.files,
      duration,
    };
    const result = importParticle(root, input.slug as string, bundle);
    let scenePath: string | undefined;
    if (
      input.studioScene &&
      typeof input.studioScene === 'object' &&
      !Array.isArray(input.studioScene)
    ) {
      const validated = validateSceneObject(input.studioScene);
      const destDir = path.dirname(resolveExisting(root, result.path));
      const sceneFile = path.join(destDir, 'studio_scene.json');
      writeAtomic(sceneFile, JSON.stringify(validated.value, null, 2));
      scenePath = `${path.posix.dirname(result.path)}/studio_scene.json`;
    }
    return { ...result, mode: 'save-as', ...(scenePath ? { scenePath } : {}) };
  }

  if (typeof input.targetPath !== 'string' || !input.targetPath.trim()) {
    throw new ConsoleError('覆盖保存需要指定目标 .effect 路径。');
  }
  const targetRel = normalizeRelativePath(input.targetPath);
  if (!targetRel.startsWith('assets/') || !/\.effect$/i.test(targetRel)) {
    throw new ConsoleError('仅允许覆盖保存项目 assets/ 下的 .effect 文件。');
  }
  if ('assets/' + entry !== targetRel) {
    throw new ConsoleError('覆盖保存的入口文件与目标路径不一致，请改用「另存为新粒子」。', 400);
  }
  const readOnly = loadReadOnlyPrefixes(root);
  if (isReadOnlyAssetPath(targetRel, readOnly)) {
    throw new ConsoleError('目标粒子路径属于只读目录，请改用「另存为新粒子」。', 403);
  }
  const existingTarget = resolveExisting(root, targetRel);
  if (!fs.lstatSync(existingTarget).isFile()) {
    throw new ConsoleError('目标 .effect 文件不存在。', 404);
  }
  const entryBytes = fileMap.get(entry) ?? fs.readFileSync(existingTarget);
  validateEffectXml(entryBytes);

  const createOnlySet = new Set(
    (input.createOnlyPaths || []).map((p) => normalizeRelativePath(p).normalize().toLowerCase())
  );

  const assetsReal = resolveExisting(root, 'assets');
  const writePairs: Array<{ abs: string; rel: string; data: Buffer; createOnly: boolean }> = [];
  for (const [rel, data] of fileMap) {
    const assetRel = 'assets/' + rel;
    const abs = path.resolve(assetsReal, rel);
    if (!abs.startsWith(assetsReal + path.sep)) {
      throw new ConsoleError(`目标路径越界：${assetRel}`);
    }
    const existing = fs.lstatSync(abs, { throwIfNoEntry: false });
    const createOnly = createOnlySet.has(rel.normalize().toLowerCase());
    if (createOnly && existing) {
      throw new ConsoleError(`新增文件与磁盘已有文件冲突，已取消写入：${assetRel}`, 409);
    }
    if (existing && (existing.isSymbolicLink() || existing.isDirectory())) {
      throw new ConsoleError(`目标位置不可写入：${assetRel}`);
    }
    // Skip untouched files so unchanged shared textures/shaders/models are not rewritten on disk.
    if (!createOnly && existing?.isFile()) {
      const current = fs.readFileSync(abs);
      if (Buffer.compare(current, data) === 0) continue;
    }
    if (isReadOnlyAssetPath(assetRel, readOnly)) {
      throw new ConsoleError(`包含只读文件，无法覆盖：${assetRel}`, 403);
    }
    writePairs.push({ abs, rel: assetRel, data, createOnly });
  }

  for (const pair of writePairs) {
    fs.mkdirSync(path.dirname(pair.abs), { recursive: true });
    const realParent = fs.realpathSync.native(path.dirname(pair.abs));
    if (realParent !== assetsReal && !realParent.startsWith(assetsReal + path.sep)) {
      throw new ConsoleError(`检测到符号链接越界：${pair.rel}`);
    }
    if (pair.createOnly) {
      try {
        fs.writeFileSync(pair.abs, pair.data, { flag: 'wx' });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new ConsoleError(`新增文件与磁盘已有文件冲突，已取消写入：${pair.rel}`, 409);
        }
        throw err;
      }
      continue;
    }
    const tmp = `${pair.abs}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, pair.data, { flag: 'wx' });
      fs.renameSync(tmp, pair.abs);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  return { path: targetRel, count: writePairs.length, mode: 'overwrite' };
}
