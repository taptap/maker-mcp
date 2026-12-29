/**
 * Lossless XML parser, inspector, mutator, and serializer for UrhoX Cascade v2 `.effect` files.
 * Preserves unknown tags, attributes, comments, Seeded modules, TypeDataMesh, TypeDataBeam2,
 * TypeDataRibbon, ParameterDynamic, and FixedRelativeBoundingBox without data loss.
 */

export interface XmlNode {
  kind: 'element' | 'comment' | 'decl';
  tag?: string;
  attrs?: Array<{ name: string; value: string }>;
  children?: XmlNode[];
  raw?: string;
  selfClosing?: boolean;
}

export interface CascadeDocument {
  nodes: XmlNode[];
  root: XmlNode;
}

export interface CascadeBurst {
  count: number;
  countLow?: number;
  time: number;
}

export interface CascadeColorPoint {
  inVal: number;
  r: number;
  g: number;
  b: number;
}

export interface CascadeAlphaPoint {
  inVal: number;
  a: number;
}

export type CascadeEmitterKind = 'sprite' | 'mesh' | 'beam' | 'ribbon';

export interface CascadeEmitterSummary {
  index: number;
  name: string;
  enabled: boolean;
  kind: CascadeEmitterKind;
  material: string;
  mesh?: string;
  origin: [number, number, number];
  rotation: [number, number, number];
  delay: number;
  duration: number;
  loops: number;
  useLocalSpace: boolean;
  screenAlignment: string;
  spawnRate: number | null;
  spawnRateType: string | null;
  bursts: CascadeBurst[];
  lifetime: number | null;
  startSize: [number, number, number] | null;
  velocity: [number, number, number] | null;
  acceleration: [number, number, number] | null;
  colorPoints: CascadeColorPoint[];
  alphaPoints: CascadeAlphaPoint[];
  moduleTypes: string[];
}

const XML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeEntities(raw: string): string {
  return raw.replace(/&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/g, (full, key: string) => {
    if (key[0] !== '#') return XML_ENTITY_MAP[key] ?? full;
    const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return full;
    return String.fromCodePoint(code);
  });
}

function encodeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function parseCascadeDoc(xml: string): CascadeDocument {
  const nodes: XmlNode[] = [];
  const stack: XmlNode[] = [];
  let pos = xml.startsWith('\uFEFF') ? 1 : 0;
  const len = xml.length;

  const pushNode = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children!.push(node);
    } else {
      nodes.push(node);
    }
  };

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) break;
    pos = lt;
    if (xml.startsWith('<?', pos)) {
      const end = xml.indexOf('?>', pos + 2);
      if (end < 0) throw new Error('XML 声明未闭合');
      pushNode({ kind: 'decl', raw: xml.slice(pos, end + 2) });
      pos = end + 2;
      continue;
    }
    if (xml.startsWith('<!--', pos)) {
      const end = xml.indexOf('-->', pos + 4);
      if (end < 0) throw new Error('XML 注释未闭合');
      pushNode({ kind: 'comment', raw: xml.slice(pos, end + 3) });
      pos = end + 3;
      continue;
    }
    if (xml.startsWith('</', pos)) {
      const end = xml.indexOf('>', pos + 2);
      if (end < 0) throw new Error('XML 闭合标签未完成');
      const closeTag = xml.slice(pos + 2, end).trim();
      const top = stack.pop();
      if (!top || top.tag !== closeTag) {
        throw new Error(`XML 标签闭合不匹配：期望 </${top?.tag ?? '?'}>，实际 </${closeTag}>`);
      }
      pos = end + 1;
      continue;
    }

    // Opening tag
    pos += 1;
    let tagEnd = pos;
    while (tagEnd < len && /[A-Za-z0-9_:-]/.test(xml[tagEnd])) tagEnd += 1;
    const tag = xml.slice(pos, tagEnd);
    if (!tag) throw new Error(`位置 ${pos} 存在无效 XML 标签`);
    pos = tagEnd;

    const attrs: Array<{ name: string; value: string }> = [];
    let selfClosing = false;
    while (pos < len) {
      while (pos < len && /\s/.test(xml[pos])) pos += 1;
      if (xml.startsWith('/>', pos)) {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (xml[pos] === '>') {
        pos += 1;
        break;
      }
      let nameEnd = pos;
      while (nameEnd < len && /[A-Za-z0-9_:-]/.test(xml[nameEnd])) nameEnd += 1;
      const name = xml.slice(pos, nameEnd);
      if (!name) throw new Error(`标签 <${tag}> 属性语法无效`);
      pos = nameEnd;
      while (pos < len && /\s/.test(xml[pos])) pos += 1;
      if (xml[pos] !== '=') throw new Error(`属性 ${name} 缺少 =`);
      pos += 1;
      while (pos < len && /\s/.test(xml[pos])) pos += 1;
      const quote = xml[pos];
      if (quote !== '"' && quote !== "'") throw new Error(`属性 ${name} 缺少引号`);
      pos += 1;
      const valEnd = xml.indexOf(quote, pos);
      if (valEnd < 0) throw new Error(`属性 ${name} 引号未闭合`);
      const value = decodeEntities(xml.slice(pos, valEnd));
      attrs.push({ name, value });
      pos = valEnd + 1;
    }

    const elem: XmlNode = { kind: 'element', tag, attrs, children: [], selfClosing };
    pushNode(elem);
    if (!selfClosing) {
      stack.push(elem);
    }
  }

  if (stack.length > 0) {
    throw new Error(`XML 标签未闭合：<${stack[stack.length - 1].tag}>`);
  }

  const root = nodes.find((n) => n.kind === 'element' && n.tag === 'ParticleSystem');
  if (!root) {
    throw new Error('未找到 <ParticleSystem> 根节点，仅支持 UrhoX Cascade .effect XML');
  }
  return { nodes, root };
}

function serializeNode(node: XmlNode, indent: string, filterFn?: (n: XmlNode) => boolean): string {
  if (node.kind === 'decl' || node.kind === 'comment') {
    return indent + (node.raw ?? '');
  }
  const attrStr = (node.attrs ?? []).map((a) => ` ${a.name}="${encodeAttr(a.value)}"`).join('');
  const children = (node.children ?? []).filter((c) => (filterFn ? filterFn(c) : true));
  if (children.length === 0) {
    return `${indent}<${node.tag}${attrStr} />`;
  }
  const childLines = children.map((c) => serializeNode(c, indent + '    ', filterFn)).join('\n');
  return `${indent}<${node.tag}${attrStr}>\n${childLines}\n${indent}</${node.tag}>`;
}

export function serializeCascadeDoc(
  doc: CascadeDocument,
  options?: { visibleEmitterIndices?: Set<number>; stripDisabled?: boolean }
): string {
  const emitters = getEmitterNodes(doc);
  const excluded = new Set<XmlNode>();
  if (options?.visibleEmitterIndices) {
    emitters.forEach((em, idx) => {
      if (!options.visibleEmitterIndices!.has(idx)) excluded.add(em);
    });
  } else if (options?.stripDisabled) {
    emitters.forEach((em) => {
      if (getAttr(em, 'enabled') === 'false' || getAttr(em, 'enabled') === '0') {
        excluded.add(em);
      }
    });
  }
  const filterFn = excluded.size > 0 ? (n: XmlNode) => !excluded.has(n) : undefined;
  const hasDecl = doc.nodes.some((n) => n.kind === 'decl');
  const lines = doc.nodes.map((n) => serializeNode(n, '', filterFn));
  if (!hasDecl) {
    lines.unshift('<?xml version="1.0" encoding="utf-8"?>');
  }
  return lines.join('\n') + '\n';
}

export function cloneXmlNode(node: XmlNode): XmlNode {
  return {
    kind: node.kind,
    tag: node.tag,
    raw: node.raw,
    selfClosing: node.selfClosing,
    attrs: node.attrs ? node.attrs.map((a) => ({ ...a })) : undefined,
    children: node.children ? node.children.map(cloneXmlNode) : undefined,
  };
}

export function getAttr(node: XmlNode | undefined, name: string): string | undefined {
  return node?.attrs?.find((a) => a.name === name)?.value;
}

export function setAttr(node: XmlNode, name: string, value: string): void {
  if (!node.attrs) node.attrs = [];
  const existing = node.attrs.find((a) => a.name === name);
  if (existing) existing.value = value;
  else node.attrs.push({ name, value });
}

export function removeAttr(node: XmlNode, name: string): void {
  if (!node.attrs) return;
  node.attrs = node.attrs.filter((a) => a.name !== name);
}

export function findChild(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return node?.children?.find((c) => c.kind === 'element' && c.tag === tag);
}

export function findChildren(node: XmlNode | undefined, tag: string): XmlNode[] {
  return (node?.children ?? []).filter((c) => c.kind === 'element' && c.tag === tag);
}

export function ensureChild(node: XmlNode, tag: string): XmlNode {
  let child = findChild(node, tag);
  if (!child) {
    child = { kind: 'element', tag, attrs: [], children: [] };
    if (!node.children) node.children = [];
    node.children.push(child);
    node.selfClosing = false;
  }
  return child;
}

export function getEmitterNodes(doc: CascadeDocument): XmlNode[] {
  return findChildren(doc.root, 'Emitter');
}

function parseNums(raw: string | undefined, expected: number, fallback: number[]): number[] {
  if (!raw) return [...fallback];
  const parts = raw
    .trim()
    .split(/\s+/)
    .map((s) => Number(s));
  if (parts.length === 1 && Number.isFinite(parts[0]) && expected > 1) {
    return Array.from({ length: expected }, () => parts[0]);
  }
  if (parts.length < expected || parts.some((n) => !Number.isFinite(n))) {
    return [...fallback];
  }
  return parts.slice(0, expected);
}

function fmtNum(n: number): string {
  const fixed = Math.abs(n) < 1e-6 ? 0 : Number(n.toFixed(4));
  return String(fixed);
}

function fmtVec(v: number[]): string {
  return v.map(fmtNum).join(' ');
}

function readDistScalar(node: XmlNode | undefined): number | null {
  if (!node) return null;
  const type = getAttr(node, 'type');
  if (type === 'Constant') {
    const n = Number(getAttr(node, 'constant'));
    return Number.isFinite(n) ? n : null;
  }
  if (type === 'Uniform') {
    const a = Number(getAttr(node, 'min'));
    const b = Number(getAttr(node, 'max'));
    if (Number.isFinite(a) && Number.isFinite(b)) return (a + b) * 0.5;
  }
  if (type === 'ConstantCurve') {
    const pt = findChild(node, 'Point');
    const n = Number(getAttr(pt, 'outVal'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function readDistVec3(node: XmlNode | undefined): [number, number, number] | null {
  if (!node) return null;
  const type = getAttr(node, 'type');
  if (type === 'Constant') {
    const raw = getAttr(node, 'constant');
    if (!raw) return null;
    const nums = parseNums(raw, 3, [1, 1, 1]);
    return [nums[0], nums[1], nums[2]];
  }
  if (type === 'Uniform') {
    const minRaw = getAttr(node, 'min');
    const maxRaw = getAttr(node, 'max');
    if (!minRaw || !maxRaw) return null;
    const a = parseNums(minRaw, 3, [0, 0, 0]);
    const b = parseNums(maxRaw, 3, [0, 0, 0]);
    return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
  }
  return null;
}

function scaleDistNode(node: XmlNode | undefined, factor: number, clampMin = 0): void {
  if (!node || !Number.isFinite(factor) || factor <= 0) return;
  const scaleStr = (raw: string): string => {
    const nums = raw
      .trim()
      .split(/\s+/)
      .map((s) => Number(s));
    if (nums.some((n) => !Number.isFinite(n))) return raw;
    return fmtVec(nums.map((n) => Math.max(clampMin, n * factor)));
  };
  const type = getAttr(node, 'type');
  if (type === 'Constant') {
    const v = getAttr(node, 'constant');
    if (v) setAttr(node, 'constant', scaleStr(v));
  } else if (type === 'Uniform') {
    const min = getAttr(node, 'min');
    const max = getAttr(node, 'max');
    if (min) setAttr(node, 'min', scaleStr(min));
    if (max) setAttr(node, 'max', scaleStr(max));
  } else if (type === 'ConstantCurve' || type === 'UniformCurve') {
    for (const pt of findChildren(node, 'Point')) {
      const outVal = getAttr(pt, 'outVal');
      if (outVal) setAttr(pt, 'outVal', scaleStr(outVal));
      const min = getAttr(pt, 'min');
      if (min) setAttr(pt, 'min', scaleStr(min));
      const max = getAttr(pt, 'max');
      if (max) setAttr(pt, 'max', scaleStr(max));
    }
  }
}

function findModule(emitter: XmlNode, types: string[]): XmlNode | undefined {
  const mods = findChild(emitter, 'Modules');
  return findChildren(mods, 'Module').find((m) => types.includes(getAttr(m, 'type') || ''));
}

function extractColorPoints(emitter: XmlNode): CascadeColorPoint[] {
  const colLife = findModule(emitter, ['ColorOverLife']);
  const colorNode = findChild(colLife, 'ColorOverLife');
  if (colorNode) {
    const type = getAttr(colorNode, 'type');
    if (type === 'ConstantCurve') {
      return findChildren(colorNode, 'Point').map((pt) => {
        const inVal = Number(getAttr(pt, 'inVal')) || 0;
        const [r, g, b] = parseNums(getAttr(pt, 'outVal'), 3, [1, 1, 1]);
        return { inVal, r, g, b };
      });
    }
    if (type === 'Constant') {
      const [r, g, b] = parseNums(getAttr(colorNode, 'constant'), 3, [1, 1, 1]);
      return [{ inVal: 0, r, g, b }];
    }
  }
  const colInit = findModule(emitter, ['Color', 'Color_Seeded']);
  const startColor = findChild(colInit, 'StartColor');
  if (startColor) {
    const raw = getAttr(startColor, 'constant') || getAttr(startColor, 'max');
    if (raw) {
      const [r, g, b] = parseNums(raw, 3, [1, 1, 1]);
      return [{ inVal: 0, r, g, b }];
    }
  }
  return [];
}

function extractAlphaPoints(emitter: XmlNode): CascadeAlphaPoint[] {
  const colLife = findModule(emitter, ['ColorOverLife']);
  const alphaNode = findChild(colLife, 'AlphaOverLife');
  if (alphaNode) {
    const type = getAttr(alphaNode, 'type');
    if (type === 'ConstantCurve') {
      return findChildren(alphaNode, 'Point').map((pt) => ({
        inVal: Number(getAttr(pt, 'inVal')) || 0,
        a: Number(getAttr(pt, 'outVal')) ?? 1,
      }));
    }
    if (type === 'Constant') {
      const a = Number(getAttr(alphaNode, 'constant'));
      return [{ inVal: 0, a: Number.isFinite(a) ? a : 1 }];
    }
  }
  return [];
}

export function summarizeEmitters(doc: CascadeDocument): CascadeEmitterSummary[] {
  return getEmitterNodes(doc).map((em, index) => {
    const req = findChild(em, 'Required');
    const spawn = findChild(em, 'Spawn');
    const rateNode = findChild(spawn, 'Rate');
    const burstList = findChild(spawn, 'BurstList');
    const bursts: CascadeBurst[] = findChildren(burstList, 'Burst').map((b) => {
      const countLowRaw = getAttr(b, 'countLow');
      return {
        count: Math.max(0, Math.round(Number(getAttr(b, 'count')) || 0)),
        ...(countLowRaw !== undefined
          ? { countLow: Math.max(0, Math.round(Number(countLowRaw) || 0)) }
          : {}),
        time: Math.max(0, Number(getAttr(b, 'time')) || 0),
      };
    });

    const meshNode = findChild(em, 'TypeDataMesh');
    const beamNode = findChild(em, 'TypeDataBeam2');
    const ribbonNode = findChild(em, 'TypeDataRibbon');
    const kind: CascadeEmitterKind = meshNode
      ? 'mesh'
      : beamNode
        ? 'beam'
        : ribbonNode
          ? 'ribbon'
          : 'sprite';

    const modsNode = findChild(em, 'Modules');
    const moduleTypes = findChildren(modsNode, 'Module')
      .map((m) => getAttr(m, 'type') || '')
      .filter(Boolean);

    const lifeMod = findModule(em, ['Lifetime', 'Lifetime_Seeded']);
    const sizeMod = findModule(em, ['Size', 'Size_Seeded']);
    const velMod = findModule(em, ['Velocity', 'Velocity_Seeded']);
    const accMod = findModule(em, ['AccelerationConstant', 'Acceleration']);

    const originVec = parseNums(getAttr(req, 'emitterOrigin'), 3, [0, 0, 0]);
    const rotVec = parseNums(getAttr(req, 'emitterRotation'), 3, [0, 0, 0]);
    const enabledRaw = getAttr(em, 'enabled');
    const enabled = enabledRaw !== 'false' && enabledRaw !== '0';
    const durRaw = Number(getAttr(req, 'emitterDuration'));
    const loopsRaw = Number(getAttr(req, 'emitterLoops'));

    return {
      index,
      name: getAttr(em, 'emitterName') || `Emitter_${index + 1}`,
      enabled,
      kind,
      material: getAttr(req, 'material') || '',
      ...(meshNode ? { mesh: getAttr(meshNode, 'mesh') || '' } : {}),
      origin: [originVec[0], originVec[1], originVec[2]],
      rotation: [rotVec[0], rotVec[1], rotVec[2]],
      delay: Math.max(0, Number(getAttr(req, 'emitterDelay')) || 0),
      duration: Number.isFinite(durRaw) && durRaw > 0 ? durRaw : 1,
      loops: Number.isFinite(loopsRaw) ? Math.round(loopsRaw) : 0,
      useLocalSpace:
        getAttr(req, 'useLocalSpace') === 'true' || getAttr(req, 'useLocalSpace') === '1',
      screenAlignment: getAttr(req, 'screenAlignment') || 'Square',
      spawnRate: readDistScalar(rateNode),
      spawnRateType: getAttr(rateNode, 'type') || null,
      bursts,
      lifetime: readDistScalar(findChild(lifeMod, 'Lifetime')),
      startSize: readDistVec3(findChild(sizeMod, 'StartSize')),
      velocity: readDistVec3(findChild(velMod, 'StartVelocity')),
      acceleration: readDistVec3(findChild(accMod, 'Acceleration')),
      colorPoints: extractColorPoints(em),
      alphaPoints: extractAlphaPoints(em),
      moduleTypes,
    };
  });
}

export function estimateEffectDuration(doc: CascadeDocument): number {
  const emitters = summarizeEmitters(doc);
  let maxEnd = 1.0;
  for (const em of emitters) {
    if (!em.enabled) continue;
    const life = em.lifetime ?? 0.5;
    const end = em.delay + em.duration + (em.loops === 1 ? life * 0.5 : 0);
    if (end > maxEnd) maxEnd = end;
  }
  return Math.min(30, Math.max(0.5, Number(maxEnd.toFixed(2))));
}

export function setEmitterEnabled(doc: CascadeDocument, index: number, enabled: boolean): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  if (enabled) removeAttr(em, 'enabled');
  else setAttr(em, 'enabled', 'false');
}

export function renameEmitter(doc: CascadeDocument, index: number, nextName: string): void {
  const em = getEmitterNodes(doc)[index];
  const trimmed = nextName.trim().slice(0, 64);
  if (!em || !trimmed) return;
  setAttr(em, 'emitterName', trimmed);
}

export function duplicateEmitter(doc: CascadeDocument, index: number): number {
  const emitters = getEmitterNodes(doc);
  const src = emitters[index];
  if (!src) return -1;
  const copy = cloneXmlNode(src);
  const baseName = getAttr(src, 'emitterName') || `Emitter_${index + 1}`;
  const existing = new Set(emitters.map((e) => getAttr(e, 'emitterName') || ''));
  let suffix = 2;
  let candidate = `${baseName}_${suffix}`;
  while (existing.has(candidate)) {
    suffix += 1;
    candidate = `${baseName}_${suffix}`;
  }
  setAttr(copy, 'emitterName', candidate);
  const rootChildren = doc.root.children ?? [];
  const rawIdx = rootChildren.indexOf(src);
  rootChildren.splice(rawIdx + 1, 0, copy);
  return index + 1;
}

export function deleteEmitter(doc: CascadeDocument, index: number): boolean {
  const emitters = getEmitterNodes(doc);
  if (emitters.length <= 1 || !emitters[index]) return false;
  const target = emitters[index];
  doc.root.children = (doc.root.children ?? []).filter((c) => c !== target);
  return true;
}

export function reorderEmitter(doc: CascadeDocument, fromIndex: number, toIndex: number): number {
  const emitters = getEmitterNodes(doc);
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= emitters.length ||
    toIndex >= emitters.length
  ) {
    return fromIndex;
  }
  const source = emitters[fromIndex];
  const target = emitters[toIndex];
  const children = doc.root.children ?? [];
  const srcPos = children.indexOf(source);
  children.splice(srcPos, 1);
  const dstPos = children.indexOf(target);
  children.splice(fromIndex < toIndex ? dstPos + 1 : dstPos, 0, source);
  return toIndex;
}

export function updateEmitterRequired(
  doc: CascadeDocument,
  index: number,
  patch: Partial<{
    origin: [number, number, number];
    rotation: [number, number, number];
    delay: number;
    duration: number;
    loops: number;
    useLocalSpace: boolean;
    screenAlignment: string;
    material: string;
  }>
): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const req = ensureChild(em, 'Required');
  if (patch.origin) setAttr(req, 'emitterOrigin', fmtVec(patch.origin));
  if (patch.rotation) setAttr(req, 'emitterRotation', fmtVec(patch.rotation));
  if (patch.delay !== undefined) {
    const v = Math.max(0, patch.delay);
    if (v === 0) removeAttr(req, 'emitterDelay');
    else setAttr(req, 'emitterDelay', fmtNum(v));
  }
  if (patch.duration !== undefined) {
    setAttr(req, 'emitterDuration', fmtNum(Math.max(0.05, patch.duration)));
  }
  if (patch.loops !== undefined) {
    setAttr(req, 'emitterLoops', String(Math.max(0, Math.round(patch.loops))));
  }
  if (patch.useLocalSpace !== undefined) {
    setAttr(req, 'useLocalSpace', patch.useLocalSpace ? 'true' : 'false');
  }
  if (patch.screenAlignment !== undefined && patch.screenAlignment.trim()) {
    setAttr(req, 'screenAlignment', patch.screenAlignment.trim());
  }
  if (patch.material !== undefined && patch.material.trim()) {
    setAttr(req, 'material', patch.material.trim());
  }
}

export function setEmitterSpawnRate(doc: CascadeDocument, index: number, rate: number): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const spawn = ensureChild(em, 'Spawn');
  const rateNode = ensureChild(spawn, 'Rate');
  setAttr(rateNode, 'type', 'Constant');
  removeAttr(rateNode, 'min');
  removeAttr(rateNode, 'max');
  rateNode.children = [];
  setAttr(rateNode, 'constant', fmtNum(Math.max(0, rate)));
}

export function setEmitterBursts(
  doc: CascadeDocument,
  index: number,
  bursts: CascadeBurst[]
): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const spawn = ensureChild(em, 'Spawn');
  const existing = findChild(spawn, 'BurstList');
  if (bursts.length === 0) {
    if (existing) spawn.children = (spawn.children ?? []).filter((c) => c !== existing);
    return;
  }
  const list = ensureChild(spawn, 'BurstList');
  list.children = bursts.map((b) => {
    const attrs: Array<{ name: string; value: string }> = [
      { name: 'count', value: String(Math.max(0, Math.round(b.count))) },
    ];
    if (b.countLow !== undefined) {
      attrs.push({ name: 'countLow', value: String(Math.max(0, Math.round(b.countLow))) });
    }
    attrs.push({ name: 'time', value: fmtNum(Math.max(0, b.time)) });
    return { kind: 'element', tag: 'Burst', attrs, children: [], selfClosing: true };
  });
}

export function setEmitterLifetime(doc: CascadeDocument, index: number, value: number): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const mods = ensureChild(em, 'Modules');
  let lifeMod = findModule(em, ['Lifetime', 'Lifetime_Seeded']);
  if (!lifeMod) {
    lifeMod = {
      kind: 'element',
      tag: 'Module',
      attrs: [{ name: 'type', value: 'Lifetime' }],
      children: [],
    };
    mods.children!.push(lifeMod);
  }
  const dist = ensureChild(lifeMod, 'Lifetime');
  const prev = readDistScalar(dist);
  const clamped = Math.max(0.05, value);
  if (prev && prev > 0 && getAttr(dist, 'type') !== 'Constant') {
    scaleDistNode(dist, clamped / prev, 0.02);
  } else {
    setAttr(dist, 'type', 'Constant');
    removeAttr(dist, 'min');
    removeAttr(dist, 'max');
    dist.children = [];
    setAttr(dist, 'constant', fmtNum(clamped));
  }
}

export function scaleEmitterLifetime(doc: CascadeDocument, index: number, factor: number): void {
  const em = getEmitterNodes(doc)[index];
  if (!em || !Number.isFinite(factor) || factor <= 0) return;
  const lifeMod = findModule(em, ['Lifetime', 'Lifetime_Seeded']);
  if (lifeMod) {
    scaleDistNode(findChild(lifeMod, 'Lifetime'), factor, 0.02);
  }
}

export function scaleEmitterSize(doc: CascadeDocument, index: number, factor: number): void {
  const em = getEmitterNodes(doc)[index];
  if (!em || !Number.isFinite(factor) || factor <= 0) return;
  const sizeMod = findModule(em, ['Size', 'Size_Seeded']);
  if (sizeMod) {
    scaleDistNode(findChild(sizeMod, 'StartSize'), factor, 0.001);
  }
}

export function setEmitterStartSize(
  doc: CascadeDocument,
  index: number,
  size: [number, number, number]
): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const mods = ensureChild(em, 'Modules');
  let sizeMod = findModule(em, ['Size', 'Size_Seeded']);
  if (!sizeMod) {
    sizeMod = {
      kind: 'element',
      tag: 'Module',
      attrs: [{ name: 'type', value: 'Size' }],
      children: [],
    };
    mods.children!.push(sizeMod);
  }
  const dist = ensureChild(sizeMod, 'StartSize');
  setAttr(dist, 'type', 'Constant');
  removeAttr(dist, 'min');
  removeAttr(dist, 'max');
  dist.children = [];
  setAttr(
    dist,
    'constant',
    fmtVec([Math.max(0.001, size[0]), Math.max(0.001, size[1]), Math.max(0.001, size[2])])
  );
}

export function scaleEmitterVelocity(doc: CascadeDocument, index: number, factor: number): void {
  const em = getEmitterNodes(doc)[index];
  if (!em || !Number.isFinite(factor) || factor <= 0) return;
  const velMod = findModule(em, ['Velocity', 'Velocity_Seeded', 'VelocityCone']);
  if (!velMod) return;
  const startVel = findChild(velMod, 'StartVelocity');
  const coneVel = findChild(velMod, 'Velocity');
  if (startVel) scaleDistNode(startVel, factor, -1e6);
  if (coneVel) scaleDistNode(coneVel, factor, -1e6);
}

export function setEmitterAcceleration(
  doc: CascadeDocument,
  index: number,
  acc: [number, number, number]
): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const mods = ensureChild(em, 'Modules');
  let accMod = findModule(em, ['AccelerationConstant', 'Acceleration']);
  if (!accMod) {
    accMod = {
      kind: 'element',
      tag: 'Module',
      attrs: [{ name: 'type', value: 'AccelerationConstant' }],
      children: [],
    };
    mods.children!.push(accMod);
  }
  const dist = ensureChild(accMod, 'Acceleration');
  setAttr(dist, 'type', 'Constant');
  removeAttr(dist, 'min');
  removeAttr(dist, 'max');
  dist.children = [];
  setAttr(dist, 'constant', fmtVec(acc));
}

export function setEmitterColorCurve(
  doc: CascadeDocument,
  index: number,
  colorPoints: CascadeColorPoint[],
  alphaPoints?: CascadeAlphaPoint[]
): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const mods = ensureChild(em, 'Modules');
  let colMod = findModule(em, ['ColorOverLife']);
  if (!colMod) {
    colMod = {
      kind: 'element',
      tag: 'Module',
      attrs: [{ name: 'type', value: 'ColorOverLife' }],
      children: [],
    };
    mods.children!.push(colMod);
  }
  if (colorPoints.length > 0) {
    const colDist = ensureChild(colMod, 'ColorOverLife');
    const sorted = [...colorPoints].sort((a, b) => a.inVal - b.inVal);
    if (sorted.length === 1) {
      setAttr(colDist, 'type', 'Constant');
      removeAttr(colDist, 'min');
      removeAttr(colDist, 'max');
      colDist.children = [];
      setAttr(colDist, 'constant', fmtVec([sorted[0].r, sorted[0].g, sorted[0].b]));
    } else {
      setAttr(colDist, 'type', 'ConstantCurve');
      removeAttr(colDist, 'constant');
      removeAttr(colDist, 'min');
      removeAttr(colDist, 'max');
      colDist.children = sorted.map((p) => ({
        kind: 'element',
        tag: 'Point',
        attrs: [
          { name: 'inVal', value: fmtNum(p.inVal) },
          { name: 'outVal', value: fmtVec([p.r, p.g, p.b]) },
        ],
        children: [],
        selfClosing: true,
      }));
    }
  }
  if (alphaPoints && alphaPoints.length > 0) {
    const alphaDist = ensureChild(colMod, 'AlphaOverLife');
    const sorted = [...alphaPoints].sort((a, b) => a.inVal - b.inVal);
    if (sorted.length === 1) {
      setAttr(alphaDist, 'type', 'Constant');
      removeAttr(alphaDist, 'min');
      removeAttr(alphaDist, 'max');
      alphaDist.children = [];
      setAttr(alphaDist, 'constant', fmtNum(sorted[0].a));
    } else {
      setAttr(alphaDist, 'type', 'ConstantCurve');
      removeAttr(alphaDist, 'constant');
      removeAttr(alphaDist, 'min');
      removeAttr(alphaDist, 'max');
      alphaDist.children = sorted.map((p) => ({
        kind: 'element',
        tag: 'Point',
        attrs: [
          { name: 'inVal', value: fmtNum(p.inVal) },
          { name: 'outVal', value: fmtNum(p.a) },
        ],
        children: [],
        selfClosing: true,
      }));
    }
  }
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return '#' + [r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '');
  if (clean.length !== 6) return [1, 1, 1];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

export { rgbToHex };

/**
 * Tint an emitter's colors toward target RGB while preserving relative brightness / luminance curve.
 */
export function tintEmitterColor(
  doc: CascadeDocument,
  index: number,
  targetRgb: [number, number, number],
  strength = 0.85
): void {
  const em = getEmitterNodes(doc)[index];
  if (!em) return;
  const s = Math.max(0, Math.min(1, strength));
  const mixColor = (r: number, g: number, b: number): [number, number, number] => {
    const lum = Math.max(0.25, Math.min(2.5, 0.299 * r + 0.587 * g + 0.114 * b));
    return [
      r * (1 - s) + targetRgb[0] * lum * s,
      g * (1 - s) + targetRgb[1] * lum * s,
      b * (1 - s) + targetRgb[2] * lum * s,
    ];
  };
  // Mutate existing ColorOverLife curve points in place so interpMode / tangents / extra attrs stay intact.
  const colLife = findModule(em, ['ColorOverLife']);
  const colorNode = findChild(colLife, 'ColorOverLife');
  if (colorNode) {
    const type = getAttr(colorNode, 'type');
    if (type === 'ConstantCurve') {
      const pts = findChildren(colorNode, 'Point');
      if (pts.length > 0) {
        for (const pt of pts) {
          const [r, g, b] = parseNums(getAttr(pt, 'outVal'), 3, [1, 1, 1]);
          setAttr(pt, 'outVal', fmtVec(mixColor(r, g, b)));
        }
        return;
      }
    } else if (type === 'Constant') {
      const [r, g, b] = parseNums(getAttr(colorNode, 'constant'), 3, [1, 1, 1]);
      setAttr(colorNode, 'constant', fmtVec(mixColor(r, g, b)));
      return;
    } else if (type === 'Uniform') {
      const minRaw = getAttr(colorNode, 'min');
      const maxRaw = getAttr(colorNode, 'max');
      if (minRaw) {
        const [r, g, b] = parseNums(minRaw, 3, [1, 1, 1]);
        setAttr(colorNode, 'min', fmtVec(mixColor(r, g, b)));
      }
      if (maxRaw) {
        const [r, g, b] = parseNums(maxRaw, 3, [1, 1, 1]);
        setAttr(colorNode, 'max', fmtVec(mixColor(r, g, b)));
      }
      if (minRaw || maxRaw) return;
    } else if (type === 'UniformCurve') {
      const pts = findChildren(colorNode, 'Point');
      if (pts.length > 0) {
        for (const pt of pts) {
          const minRaw = getAttr(pt, 'min');
          const maxRaw = getAttr(pt, 'max');
          if (minRaw) {
            const [r, g, b] = parseNums(minRaw, 3, [1, 1, 1]);
            setAttr(pt, 'min', fmtVec(mixColor(r, g, b)));
          }
          if (maxRaw) {
            const [r, g, b] = parseNums(maxRaw, 3, [1, 1, 1]);
            setAttr(pt, 'max', fmtVec(mixColor(r, g, b)));
          }
        }
        return;
      }
    }
  }
  const summary = summarizeEmitters(doc)[index];
  if (summary.colorPoints.length > 0) {
    const nextPts = summary.colorPoints.map((pt) => {
      const [r, g, b] = mixColor(pt.r, pt.g, pt.b);
      return { inVal: pt.inVal, r, g, b };
    });
    setEmitterColorCurve(doc, index, nextPts);
  } else {
    setEmitterColorCurve(doc, index, [
      { inVal: 0, r: targetRgb[0], g: targetRgb[1], b: targetRgb[2] },
      { inVal: 1, r: targetRgb[0] * 0.8, g: targetRgb[1] * 0.8, b: targetRgb[2] * 0.8 },
    ]);
  }
}

export function applyGlobalAdjustments(
  doc: CascadeDocument,
  options: {
    sizeFactor?: number;
    durationFactor?: number;
    tintRgb?: [number, number, number];
    tintStrength?: number;
    targetIndices?: Set<number>;
  }
): void {
  const summaries = summarizeEmitters(doc);
  summaries.forEach((em) => {
    if (options.targetIndices ? !options.targetIndices.has(em.index) : !em.enabled) return;
    if (options.sizeFactor && options.sizeFactor > 0 && options.sizeFactor !== 1) {
      scaleEmitterSize(doc, em.index, options.sizeFactor);
    }
    if (options.durationFactor && options.durationFactor > 0 && options.durationFactor !== 1) {
      updateEmitterRequired(doc, em.index, {
        delay: em.delay * options.durationFactor,
        duration: em.duration * options.durationFactor,
      });
      if (em.bursts.length > 0) {
        setEmitterBursts(
          doc,
          em.index,
          em.bursts.map((b) => ({ ...b, time: b.time * options.durationFactor! }))
        );
      }
      scaleEmitterLifetime(doc, em.index, options.durationFactor);
    }
    if (options.tintRgb) {
      tintEmitterColor(doc, em.index, options.tintRgb, options.tintStrength ?? 0.85);
    }
  });
}

const RENDER_MODE_STMT_RE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(\brender_mode\s+[^;]+;)/g;

export function toggleShaderBlendMode(
  shaderSource: string,
  target: 'blend_add' | 'blend_mix'
): string {
  let replaced = false;
  const out = shaderSource.replace(RENDER_MODE_STMT_RE, (full, stmt) => {
    if (!stmt) return full;
    replaced = true;
    if (/\b(blend_add|blend_mix)\b/.test(stmt)) {
      return stmt.replace(/\b(blend_add|blend_mix)\b/g, target);
    }
    return stmt.replace(/;$/, `, ${target};`);
  });
  return replaced ? out : shaderSource;
}

export function detectShaderBlendMode(shaderSource: string): 'blend_add' | 'blend_mix' | 'unknown' {
  for (const m of shaderSource.matchAll(RENDER_MODE_STMT_RE)) {
    const stmt = m[1];
    if (!stmt) continue;
    if (/\bblend_add\b/.test(stmt)) return 'blend_add';
    if (/\bblend_mix\b/.test(stmt)) return 'blend_mix';
  }
  return 'unknown';
}

const SHADER_TINT_MARKER_RE = /\n?\s*\/\* __maker_tint__ \*\/[^\n]*/g;

function findMatchingBraceClose(source: string, openBraceIdx: number): number {
  let depth = 0;
  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      const nl = source.indexOf('\n', i + 2);
      if (nl < 0) return -1;
      i = nl;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Apply or clear a luminance-preserving tint on a UrhoX spatial particle shader's `ALBEDO`.
 * Uses a single reversible marker line before the end of `fragment()` so original shader math stays intact.
 */
export function applyShaderAlbedoTint(
  shaderSource: string,
  targetRgb: [number, number, number] | null,
  strength = 0.88
): string {
  const cleaned = shaderSource.replace(SHADER_TINT_MARKER_RE, '');
  if (!targetRgb) return cleaned;
  const fragMatch = /\bvoid\s+fragment\s*\(\s*\)\s*\{/.exec(cleaned);
  if (!fragMatch) return cleaned;
  const openIdx = fragMatch.index + fragMatch[0].length - 1;
  const closeIdx = findMatchingBraceClose(cleaned, openIdx);
  if (closeIdx <= openIdx) return cleaned;
  const r = fmtNum(Math.max(0, Math.min(2, targetRgb[0])));
  const g = fmtNum(Math.max(0, Math.min(2, targetRgb[1])));
  const b = fmtNum(Math.max(0, Math.min(2, targetRgb[2])));
  const s = fmtNum(Math.max(0, Math.min(1, strength)));
  const line = `\n    /* __maker_tint__ */ ALBEDO = mix(ALBEDO, vec3(${r}, ${g}, ${b}) * max(ALBEDO.r, max(ALBEDO.g, ALBEDO.b)), ${s});\n`;
  return cleaned.slice(0, closeIdx) + line + cleaned.slice(closeIdx);
}

function rewriteRefsInText(ext: string, text: string, mapRef: (ref: string) => string): string {
  if (ext === '.shader' || ext === '.shaderinc') {
    return text.replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(#\s*include\s*")([^"\r\n]+)"/g,
      (full, prefix, ref) => (prefix ? `${prefix}${mapRef(ref)}"` : full)
    );
  }
  if (ext === '.material') {
    return text.replace(
      /(\s)(name|texture|surface|ref)(\s*=\s*)(["'])(.*?)\4/g,
      (full, sp, key, eq, quote, ref) => {
        const next = mapRef(ref);
        return next === ref ? full : `${sp}${key}${eq}${quote}${next}${quote}`;
      }
    );
  }
  return text;
}

/**
 * Merge selected `<Emitter>` layers from a secondary `.effect` bundle into the current document,
 * prefixing and copying all referenced `.material`, `.shader`, `.shaderinc`, `.png`, `.xml`, `.mdl`
 * dependencies into `targetFiles` so there are zero filename collisions.
 */
export function mergeEmittersFromBundle(input: {
  targetDoc: CascadeDocument;
  targetFiles: Map<string, Uint8Array>;
  sourceXml: string;
  sourceFiles: Map<string, Uint8Array>;
  sourceEntryPath?: string;
  emitterIndices: number[];
  prefix: string;
  targetBaseDir?: string;
  isPrefixTaken?: (candidateDestPrefix: string) => boolean;
}): { addedCount: number; copiedFiles: string[] } {
  const {
    targetDoc,
    targetFiles,
    sourceXml,
    sourceFiles,
    sourceEntryPath,
    emitterIndices,
    prefix,
    targetBaseDir,
    isPrefixTaken,
  } = input;
  const baseDirPrefix = targetBaseDir
    ? targetBaseDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') + '/'
    : '';
  const basePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '') || 'merged';
  const hasPrefixCollision = (cand: string): boolean => {
    const fullPrefix = `${baseDirPrefix}${cand}`;
    if (isPrefixTaken?.(fullPrefix)) return true;
    const p = `${fullPrefix}/`.toLowerCase();
    for (const k of targetFiles.keys()) {
      if (k.toLowerCase().startsWith(p)) return true;
    }
    return false;
  };
  let safePrefix = basePrefix;
  let suffix = 2;
  while (hasPrefixCollision(safePrefix)) {
    safePrefix = `${basePrefix}_${suffix++}`;
  }
  const destPrefix = `${baseDirPrefix}${safePrefix}`;
  const sourceDoc = parseCascadeDoc(sourceXml);
  const sourceEmitters = getEmitterNodes(sourceDoc);
  const existingNames = new Set(
    getEmitterNodes(targetDoc).map((e) => getAttr(e, 'emitterName') || '')
  );

  const copiedMap = new Map<string, string>();
  const copiedFiles: string[] = [];
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const normalizePosix = (rawPath: string): string => {
    const parts = rawPath.replace(/\\/g, '/').split('/');
    const out: string[] = [];
    for (const seg of parts) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (out.length > 0) out.pop();
        continue;
      }
      out.push(seg);
    }
    return out.join('/');
  };

  const lookupSourceKey = (candidate: string): string | undefined => {
    if (sourceFiles.has(candidate)) return candidate;
    const lower = candidate.toLowerCase();
    for (const k of sourceFiles.keys()) {
      if (k.toLowerCase() === lower) return k;
    }
    return undefined;
  };

  const resolveSourceKey = (
    ref: string,
    fromKey?: string,
    preferRelative = false
  ): string | undefined => {
    const clean = ref.replace(/\\/g, '/').trim();
    if (!clean) return undefined;
    const lookupRelative = (): string | undefined => {
      if (!fromKey) return undefined;
      const slash = fromKey.lastIndexOf('/');
      if (slash <= 0) return undefined;
      const relativeCand = normalizePosix(`${fromKey.slice(0, slash)}/${clean}`);
      return lookupSourceKey(relativeCand);
    };
    const lookupRoot = (): string | undefined => lookupSourceKey(normalizePosix(clean));
    if (preferRelative || clean.startsWith('../')) {
      return lookupRelative() ?? lookupRoot();
    }
    return lookupRoot() ?? lookupRelative();
  };

  const copyDependency = (ref: string, fromKey?: string, preferRelative = false): string => {
    const srcKey = resolveSourceKey(ref, fromKey, preferRelative);
    if (!srcKey) return ref;
    const existingDest = copiedMap.get(srcKey);
    if (existingDest) return existingDest;

    const destKey = `${destPrefix}/${srcKey}`;
    copiedMap.set(srcKey, destKey);

    const raw = sourceFiles.get(srcKey)!;
    const dot = srcKey.lastIndexOf('.');
    const ext = dot >= 0 ? srcKey.slice(dot).toLowerCase() : '';
    if (ext === '.material' || ext === '.shader' || ext === '.shaderinc') {
      const text = decoder.decode(raw);
      const preferRelativeDeps = ext === '.shader' || ext === '.shaderinc';
      const rewritten = rewriteRefsInText(ext, text, (depRef) =>
        copyDependency(depRef, srcKey, preferRelativeDeps)
      );
      targetFiles.set(destKey, encoder.encode(rewritten));
    } else {
      targetFiles.set(destKey, new Uint8Array(raw));
      if (/\.(png|jpe?g|webp|dds|ktx|tga)$/i.test(ext)) {
        const sidecar = srcKey.replace(/\.[^.]+$/, '.xml');
        if (sourceFiles.has(sidecar)) copyDependency(sidecar);
      }
    }
    copiedFiles.push(destKey);
    return destKey;
  };

  let addedCount = 0;
  for (const idx of emitterIndices) {
    const srcEm = sourceEmitters[idx];
    if (!srcEm) continue;
    const cloned = cloneXmlNode(srcEm);
    let name = getAttr(cloned, 'emitterName') || `Layer_${idx + 1}`;
    if (existingNames.has(name)) {
      let n = 2;
      while (existingNames.has(`${name}_${n}`)) n += 1;
      name = `${name}_${n}`;
    }
    existingNames.add(name);
    setAttr(cloned, 'emitterName', name);

    const req = findChild(cloned, 'Required');
    const matRef = getAttr(req, 'material');
    if (req && matRef) {
      setAttr(req, 'material', copyDependency(matRef, sourceEntryPath));
    }
    const mesh = findChild(cloned, 'TypeDataMesh');
    const meshRef = getAttr(mesh, 'mesh');
    if (mesh && meshRef) {
      setAttr(mesh, 'mesh', copyDependency(meshRef, sourceEntryPath));
    }

    targetDoc.root.children!.push(cloned);
    addedCount += 1;
  }

  return { addedCount, copiedFiles };
}
