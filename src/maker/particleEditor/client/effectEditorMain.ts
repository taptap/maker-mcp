import { unzipSync, zipSync } from 'fflate';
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
  rgbToHex,
  scaleEmitterSize,
  scaleEmitterVelocity,
  serializeCascadeDoc,
  setEmitterAcceleration,
  setEmitterBursts,
  setEmitterColorCurve,
  setEmitterEnabled,
  setEmitterLifetime,
  setEmitterSpawnRate,
  setEmitterStartSize,
  summarizeEmitters,
  tintEmitterColor,
  toggleShaderBlendMode,
  updateEmitterRequired,
  type CascadeBurst,
  type CascadeDocument,
  type CascadeEmitterSummary,
} from '../cascadeXml';
const _qs = new URLSearchParams(window.location.search);
const PROJECT_KEY = (_qs.get('project') || '').trim();
const API_BASE = PROJECT_KEY
  ? `/api/projects/${encodeURIComponent(PROJECT_KEY)}/particle-editor`
  : '/api/particle-editor';

interface LoadedBundlePayload {
  id: string;
  name: string;
  source: 'library' | 'project' | 'local';
  sourcePath?: string;
  slug?: string;
  entry: string;
  duration: number;
  files: Array<{ path: string; data: string }>;
}

interface SnapshotState {
  xml: string;
  files: Array<[string, Uint8Array]>;
  selectedIndex: number;
  soloIndices: number[];
  version: number;
}

const particlesApiBase = PROJECT_KEY
  ? `/api/projects/${encodeURIComponent(PROJECT_KEY)}/particles/`
  : '/api/particles/';

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function setStatus(msg: string): void {
  get('efx-status').textContent = msg;
}

const SWATCHES = [
  { name: '烈焰红', hex: '#ff5a26' },
  { name: '雷霆青', hex: '#38d2ff' },
  { name: '虚空紫', hex: '#a65cff' },
  { name: '圣光金', hex: '#ffd24c' },
  { name: '寒霜蓝', hex: '#63a4ff' },
  { name: '森语绿', hex: '#4ee685' },
  { name: '绯红血', hex: '#e82e52' },
  { name: '纯白光', hex: '#ffffff' },
];

// Editor state
let currentMeta: {
  id: string;
  name: string;
  source: 'library' | 'project' | 'local';
  sourcePath?: string;
  slug?: string;
  entry: string;
  duration: number;
} | null = null;
let doc: CascadeDocument | null = null;
let bundleFiles = new Map<string, Uint8Array>();
let initialSnapshot: SnapshotState | null = null;
let undoStack: SnapshotState[] = [];
let redoStack: SnapshotState[] = [];
let selectedIndex = 0;
let soloIndices = new Set<number>();
let dirty = false;
let docGeneration = 0;
let editVersion = 0;
let savedVersion = 0;
let nextEditVersion = 1;
let lastNotifiedDirty = false;
let lastNotifiedGen = -1;
let lastNotifiedVersion = -1;
let originalTextureBytes = new Map<string, Uint8Array>();
let projectEffectPaths: string[] = [];

// UrhoX WASM viewer state
let viewerFrame: HTMLIFrameElement | null = null;
let engineReady = false;
let requestId = 0;
let pendingLoad: { preserve: boolean; targetTime: number } | null = null;
let lastTime = 0;
let lastDuration = 1.5;
let isPaused = false;
let autoPausedByHost = false;
let keepPausedOnReload = false;
let reloadTargetTime = -1;
let hotTimer = 0;
let watchdog = 0;
let engineInitWatchdog = 0;
let viewerFailed = false;
let previewObjectUrls: string[] = [];
let texSwapSeq = 0;
let pickerLoadSeq = 0;
let mergeLoadSeq = 0;

function clearPreviewUrls(): void {
  previewObjectUrls.forEach((u) => URL.revokeObjectURL(u));
  previewObjectUrls = [];
}

function bytesEqual(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function syncDirtyState(forceNotify = false): void {
  const nextDirty = Boolean(doc) && editVersion !== savedVersion;
  dirty = nextDirty;
  const changed =
    forceNotify ||
    nextDirty !== lastNotifiedDirty ||
    docGeneration !== lastNotifiedGen ||
    editVersion !== lastNotifiedVersion;
  if (changed) {
    lastNotifiedDirty = nextDirty;
    lastNotifiedGen = docGeneration;
    lastNotifiedVersion = editVersion;
    if (window.parent !== window) {
      window.parent.postMessage(
        { type: 'maker-effect-editor:dirty', dirty, docGeneration, editVersion },
        window.location.origin
      );
    }
  }
}

function captureSnapshot(): SnapshotState {
  const xml = doc ? serializeCascadeDoc(doc) : '';
  // Share immutable Uint8Array references across undo states (edits always replace entries rather than mutating bytes in place).
  const files: Array<[string, Uint8Array]> = [];
  for (const [k, v] of bundleFiles) {
    if (k === currentMeta?.entry) continue;
    files.push([k, v]);
  }
  return {
    xml,
    files,
    selectedIndex,
    soloIndices: [...soloIndices],
    version: editVersion,
  };
}

function applySnapshot(snap: SnapshotState): void {
  if (!currentMeta) return;
  doc = parseCascadeDoc(snap.xml);
  bundleFiles = new Map();
  for (const [k, v] of snap.files) bundleFiles.set(k, v);
  bundleFiles.set(currentMeta.entry, encoder.encode(snap.xml));
  const count = summarizeEmitters(doc).length;
  selectedIndex = Math.max(0, Math.min(snap.selectedIndex, count - 1));
  soloIndices = new Set(snap.soloIndices.filter((i) => i >= 0 && i < count));
  editVersion = snap.version;
  syncDirtyState();
  renderAll();
  scheduleHotReload();
}

function pushUndo(): void {
  if (!doc || !currentMeta) return;
  undoStack.push(captureSnapshot());
  if (undoStack.length > 50) undoStack.shift();
  redoStack = [];
  editVersion = nextEditVersion++;
  syncDirtyState();
  updateHeaderState();
}

function syncEntryXmlToBundle(): void {
  if (!doc || !currentMeta) return;
  const fullXml = serializeCascadeDoc(doc);
  bundleFiles.set(currentMeta.entry, encoder.encode(fullXml));
}

function getVisibleEmitterSet(): Set<number> | undefined {
  if (!doc) return undefined;
  const list = summarizeEmitters(doc);
  if (soloIndices.size > 0) {
    return new Set([...soloIndices].filter((i) => i >= 0 && i < list.length));
  }
  const visible = new Set<number>();
  list.forEach((em) => {
    if (em.enabled) visible.add(em.index);
  });
  return visible;
}

function buildPreviewFiles(): Array<{ path: string; data: ArrayBuffer }> {
  if (!doc || !currentMeta) return [];
  const visibleSet = getVisibleEmitterSet();
  const previewXml = serializeCascadeDoc(doc, { visibleEmitterIndices: visibleSet });
  const previewBytes = encoder.encode(previewXml);
  const out: Array<{ path: string; data: ArrayBuffer }> = [];
  for (const [p, raw] of bundleFiles) {
    const bytes = p === currentMeta.entry ? previewBytes : raw;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    out.push({ path: p, data: copy.buffer });
  }
  return out;
}

function sendViewer(msg: Record<string, unknown>, transfer?: Transferable[]): void {
  if (!viewerFrame?.contentWindow) return;
  viewerFrame.contentWindow.postMessage(msg, '*', transfer);
}

function sendControl(action: string, value = 0): void {
  sendViewer({ type: 'liveControl', requestId, action, value });
}

function ensureViewer(): void {
  if (viewerFrame) return;
  viewerFailed = false;
  engineReady = false;
  clearTimeout(engineInitWatchdog);
  const frame = document.createElement('iframe');
  frame.title = 'UrhoX 3D 原生粒子舞台';
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.allow = 'cross-origin-isolated';
  frame.src = particlesApiBase + 'viewer';
  get('efx-stage').prepend(frame);
  viewerFrame = frame;
  engineInitWatchdog = window.setTimeout(() => {
    if (engineReady) return;
    viewerFailed = true;
    get('efx-hot-badge').hidden = true;
    showVeil('UrhoX 引擎初始化超时，请检查浏览器 WebGPU 支持后重试。', true);
  }, 35000);
}

function showVeil(text: string, withRetry = false): void {
  const veil = get('efx-veil');
  veil.hidden = false;
  veil.replaceChildren();
  if (!withRetry) {
    const sp = document.createElement('span');
    sp.className = 'efx-spinner';
    veil.append(sp);
  }
  const msg = document.createElement('span');
  msg.textContent = text;
  veil.append(msg);
  if (withRetry) {
    const btn = document.createElement('button');
    btn.className = 'primary';
    btn.textContent = '重试启动渲染引擎';
    btn.onclick = () => {
      viewerFrame?.remove();
      viewerFrame = null;
      engineReady = false;
      ensureViewer();
      dispatchBundleToViewer(false, -1);
    };
    veil.append(btn);
  }
}

function dispatchBundleToViewer(preserve: boolean, targetTime: number): void {
  if (!doc || !currentMeta) return;
  ensureViewer();
  pendingLoad = { preserve, targetTime };
  if (!engineReady) {
    showVeil('正在初始化 UrhoX 实时渲染引擎…');
    return;
  }
  const id = ++requestId;
  clearTimeout(watchdog);
  if (preserve) {
    get('efx-hot-badge').hidden = false;
  } else {
    showVeil('正在载入粒子资源…');
  }
  watchdog = window.setTimeout(() => {
    viewerFailed = true;
    get('efx-hot-badge').hidden = true;
    showVeil('UrhoX 播放器加载超时，请检查网络与浏览器 WebGPU 支持。', true);
  }, 45000);

  const files = buildPreviewFiles();
  const estDur = Math.max(currentMeta.duration || 0, estimateEffectDuration(doc));
  lastDuration = estDur;
  pendingLoad = null;
  sendViewer(
    {
      type: 'loadBundle',
      requestId: id,
      bundleId: currentMeta.id + ':' + id,
      entry: currentMeta.entry,
      duration: estDur,
      preserve,
      targetTime,
      files,
    },
    files.map((f) => f.data)
  );
}

function scheduleHotReload(): void {
  syncEntryXmlToBundle();
  clearTimeout(hotTimer);
  hotTimer = window.setTimeout(() => {
    keepPausedOnReload = isPaused;
    reloadTargetTime = isPaused ? lastTime : -1;
    dispatchBundleToViewer(true, reloadTargetTime);
  }, 150);
}

window.addEventListener('message', (event) => {
  // Messages from Maker Console parent
  if (event.origin === window.location.origin && event.source === window.parent) {
    const msg = event.data as {
      type?: string;
      bundle?: LoadedBundlePayload;
      expectedDocGeneration?: number;
      expectedEditVersion?: number;
    } | null;
    if (!msg?.type) return;
    if (msg.type === 'maker-effect-editor:load-bundle' && msg.bundle) {
      const confirmedSameVersion =
        msg.expectedDocGeneration === docGeneration && msg.expectedEditVersion === editVersion;
      loadBundle(msg.bundle, { force: !dirty || confirmedSameVersion });
    } else if (msg.type === 'maker-effect-editor:pause') {
      if (!isPaused && engineReady) {
        autoPausedByHost = true;
        sendControl('setPaused', 1);
      }
    } else if (msg.type === 'maker-effect-editor:resume') {
      if (autoPausedByHost && engineReady) {
        autoPausedByHost = false;
        sendControl('setPaused', 0);
      }
    }
    return;
  }

  // Messages from sandboxed UrhoX live-embed iframe
  if (!viewerFrame || event.source !== viewerFrame.contentWindow || event.origin !== 'null') return;
  const m = event.data as Record<string, unknown> | null;
  if (!m) return;
  if (m.requestId != null && m.requestId !== requestId) return;

  if (m.type === 'engineReady') {
    clearTimeout(engineInitWatchdog);
    engineReady = true;
    viewerFailed = false;
    if (pendingLoad) {
      dispatchBundleToViewer(pendingLoad.preserve, pendingLoad.targetTime);
    } else if (doc) {
      dispatchBundleToViewer(false, -1);
    }
    return;
  }
  if (m.type === 'liveError') {
    clearTimeout(watchdog);
    clearTimeout(engineInitWatchdog);
    get('efx-hot-badge').hidden = true;
    const errText = typeof m.error === 'string' ? m.error : '粒子渲染失败';
    showVeil(errText, true);
    setStatus('渲染提示：' + errText);
    return;
  }
  if (m.type === 'engineProgress' && typeof m.text === 'string' && !get('efx-veil').hidden) {
    showVeil(m.text || '正在加载 UrhoX 引擎…');
    return;
  }
  if (m.type === 'warmupReady') {
    clearTimeout(watchdog);
    sendViewer({ type: 'startPlayback', requestId });
    return;
  }
  if (m.type === 'liveKey' && m.eventType === 'keydown' && !m.repeat) {
    if (m.code === 'Space') sendControl('togglePlay');
    if (m.code === 'KeyR') sendControl('replay');
    return;
  }
  if (m.type === 'liveState' && typeof m.time === 'number' && typeof m.duration === 'number') {
    clearTimeout(watchdog);
    get('efx-veil').hidden = true;
    get('efx-hot-badge').hidden = true;
    if (keepPausedOnReload) {
      keepPausedOnReload = false;
      const t = reloadTargetTime;
      reloadTargetTime = -1;
      if (!m.paused) sendControl('setPaused', 1);
      if (t >= 0) sendControl('seek', t);
    }
    lastTime = m.time;
    lastDuration = Math.max(0.05, m.duration);
    isPaused = Boolean(m.paused);
    get('efx-play').textContent = isPaused ? '播放' : '暂停';
    const seek = get<HTMLInputElement>('efx-seek');
    seek.max = String(lastDuration);
    if (!seek.matches(':active')) seek.value = String(m.time);
    get('efx-clock').textContent = `${m.time.toFixed(2)} / ${lastDuration.toFixed(2)} s`;
    updatePlayhead();
  }
});

function updatePlayhead(): void {
  const tracks = get('efx-tl-tracks');
  const line = tracks.querySelector('.efx-playhead') as HTMLElement | null;
  if (!line || !doc) return;
  const span = getTimelineSpan();
  const pct = Math.max(0, Math.min(100, (lastTime / span) * 100));
  line.style.left = `calc(118px + (100% - 118px) * ${pct / 100})`;
}

function getTimelineSpan(): number {
  if (!doc) return 2;
  const emitters = summarizeEmitters(doc);
  let maxEnd = Math.max(1.2, lastDuration);
  for (const em of emitters) {
    maxEnd = Math.max(maxEnd, em.delay + em.duration);
    for (const b of em.bursts) maxEnd = Math.max(maxEnd, em.delay + b.time + 0.2);
  }
  return Number(Math.max(1, maxEnd * 1.12).toFixed(2));
}

function loadBundle(payload: LoadedBundlePayload, options?: { force?: boolean }): boolean {
  if (dirty && !options?.force) {
    const ok = window.confirm('当前粒子有未保存修改，切换将放弃这些修改，确定继续？');
    if (!ok) return false;
  }
  try {
    const fileMap = new Map<string, Uint8Array>();
    for (const f of payload.files) {
      fileMap.set(f.path, base64ToBytes(f.data));
    }
    const entryBytes = fileMap.get(payload.entry);
    if (!entryBytes) throw new Error(`粒子包缺少入口文件 ${payload.entry}`);
    const xml = decoder.decode(entryBytes);
    const parsed = parseCascadeDoc(xml);

    currentMeta = {
      id: payload.id,
      name: payload.name,
      source: payload.source,
      sourcePath: payload.sourcePath,
      slug: payload.slug,
      entry: payload.entry,
      duration: payload.duration || estimateEffectDuration(parsed),
    };
    doc = parsed;
    bundleFiles = fileMap;
    originalTextureBytes = new Map();
    for (const [k, v] of fileMap) {
      if (/\.(png|jpe?g|webp)$/i.test(k)) {
        originalTextureBytes.set(k, new Uint8Array(v));
      }
    }
    clearTimeout(hotTimer);
    keepPausedOnReload = false;
    reloadTargetTime = -1;
    autoPausedByHost = false;
    docGeneration += 1;
    pickerLoadSeq += 1;
    texSwapSeq += 1;
    selectedIndex = 0;
    soloIndices.clear();
    undoStack = [];
    redoStack = [];
    editVersion = nextEditVersion++;
    savedVersion = editVersion;
    syncDirtyState(true);
    initialSnapshot = captureSnapshot();
    // Sync playback controls to viewer defaults on fresh load
    get('efx-loop').setAttribute('aria-pressed', 'true');
    get<HTMLSelectElement>('efx-speed').value = '1';
    get<HTMLSelectElement>('efx-camera').value = '1';
    renderAll();
    dispatchBundleToViewer(false, -1);
    setStatus(`已加载「${payload.name}」 · 共 ${summarizeEmitters(parsed).length} 个 Emitter 图层`);
    return true;
  } catch (err) {
    setStatus('加载粒子失败：' + (err as Error).message);
    return false;
  }
}

function updateHeaderState(): void {
  const loaded = Boolean(currentMeta && doc);
  for (const id of [
    'efx-merge-btn',
    'efx-save-btn',
    'efx-xml-btn',
    'efx-download-zip',
    'efx-dup-layer',
    'efx-show-all',
  ]) {
    get<HTMLButtonElement>(id).disabled = !loaded;
  }
  if (!currentMeta || !doc) {
    get<HTMLButtonElement>('efx-undo').disabled = true;
    get<HTMLButtonElement>('efx-redo').disabled = true;
    get<HTMLButtonElement>('efx-reset').disabled = true;
    return;
  }
  const count = summarizeEmitters(doc).length;
  get('efx-name').textContent = currentMeta.name;
  const badgeMap = {
    library: '公共粒子库',
    project: '项目粒子',
    local: '本地文件',
  };
  const badgeEl = get('efx-source-badge');
  badgeEl.hidden = false;
  badgeEl.textContent = badgeMap[currentMeta.source];
  get('efx-layer-count').textContent = `${count} 层`;
  get('efx-dirty').hidden = !dirty;
  get<HTMLButtonElement>('efx-undo').disabled = undoStack.length === 0;
  get<HTMLButtonElement>('efx-redo').disabled = redoStack.length === 0;
  get<HTMLButtonElement>('efx-reset').disabled = !dirty && undoStack.length === 0;
  get('efx-clear-solo').hidden = soloIndices.size === 0;
}

function renderLayerList(): void {
  const host = get('efx-layer-list');
  host.replaceChildren();
  if (!doc) return;
  const filter = get<HTMLInputElement>('efx-layer-filter').value.trim().toLowerCase();
  const emitters = summarizeEmitters(doc);

  for (const em of emitters) {
    if (
      filter &&
      !em.name.toLowerCase().includes(filter) &&
      !em.material.toLowerCase().includes(filter)
    ) {
      continue;
    }
    const row = document.createElement('div');
    row.className = 'efx-layer-row';
    if (em.index === selectedIndex) row.classList.add('selected');
    if (!em.enabled) row.classList.add('hidden-layer');
    if (soloIndices.size > 0 && !soloIndices.has(em.index)) row.classList.add('dimmed-by-solo');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(em.index === selectedIndex));
    row.onclick = () => {
      selectedIndex = em.index;
      renderAll();
    };

    const eyeBtn = document.createElement('button');
    eyeBtn.className = 'efx-icon-btn';
    eyeBtn.title = em.enabled ? '隐藏该层' : '显示该层';
    eyeBtn.textContent = em.enabled ? '👁' : '◌';
    eyeBtn.onclick = (e) => {
      e.stopPropagation();
      pushUndo();
      setEmitterEnabled(doc!, em.index, !em.enabled);
      renderAll();
      scheduleHotReload();
      setStatus(`${!em.enabled ? '显示' : '隐藏'}图层：${em.name}`);
    };

    const soloBtn = document.createElement('button');
    soloBtn.className = 'efx-icon-btn' + (soloIndices.has(em.index) ? ' solo-on' : '');
    soloBtn.title = '独显该层 (Solo)';
    soloBtn.textContent = 'S';
    soloBtn.onclick = (e) => {
      e.stopPropagation();
      if (soloIndices.has(em.index)) soloIndices.delete(em.index);
      else soloIndices.add(em.index);
      renderAll();
      scheduleHotReload();
      setStatus(soloIndices.size ? `独显模式（${soloIndices.size} 层）` : '已退出独显模式');
    };

    const meta = document.createElement('div');
    meta.className = 'efx-layer-meta';
    const title = document.createElement('div');
    title.className = 'efx-layer-title';
    const badge = document.createElement('span');
    badge.className = `efx-kind ${em.kind}`;
    badge.textContent = em.kind;
    const nameEl = document.createElement('strong');
    nameEl.textContent = em.name;
    title.append(badge, nameEl);
    const sub = document.createElement('span');
    sub.className = 'efx-layer-sub';
    sub.textContent = `${em.material.split('/').pop() || '无材质'} · ${em.delay.toFixed(2)}s+${em.duration.toFixed(2)}s`;
    meta.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'efx-layer-actions';
    const mkAct = (label: string, titleText: string, cls: string, fn: () => void) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.title = titleText;
      if (cls) b.className = cls;
      b.onclick = (e) => {
        e.stopPropagation();
        fn();
      };
      return b;
    };
    const remapSoloSwap = (a: number, b: number) => {
      const hasA = soloIndices.has(a);
      const hasB = soloIndices.has(b);
      if (hasA) soloIndices.add(b);
      else soloIndices.delete(b);
      if (hasB) soloIndices.add(a);
      else soloIndices.delete(a);
    };
    actions.append(
      mkAct('↑', '上移一层', '', () => {
        if (em.index === 0) return;
        pushUndo();
        const prevIdx = em.index - 1;
        selectedIndex = reorderEmitter(doc!, em.index, prevIdx);
        remapSoloSwap(em.index, prevIdx);
        renderAll();
        scheduleHotReload();
      }),
      mkAct('↓', '下移一层', '', () => {
        if (em.index >= emitters.length - 1) return;
        pushUndo();
        const nextIdx = em.index + 1;
        selectedIndex = reorderEmitter(doc!, em.index, nextIdx);
        remapSoloSwap(em.index, nextIdx);
        renderAll();
        scheduleHotReload();
      }),
      mkAct('✕', '删除该层', 'del', () => {
        if (emitters.length <= 1) {
          setStatus('至少保留 1 个 Emitter 图层');
          return;
        }
        pushUndo();
        deleteEmitter(doc!, em.index);
        const remapped = new Set<number>();
        for (const s of soloIndices) {
          if (s < em.index) remapped.add(s);
          else if (s > em.index) remapped.add(s - 1);
        }
        soloIndices = remapped;
        selectedIndex = Math.max(0, Math.min(selectedIndex, emitters.length - 2));
        renderAll();
        scheduleHotReload();
        setStatus(`已删除图层：${em.name}`);
      })
    );

    row.append(eyeBtn, soloBtn, meta, actions);
    host.append(row);
  }
}

function renderTimeline(): void {
  const ruler = get('efx-tl-ruler');
  const tracks = get('efx-tl-tracks');
  ruler.replaceChildren();
  tracks.replaceChildren();
  if (!doc) return;

  const rawSpan = getTimelineSpan();
  const span = Number.isFinite(rawSpan) && rawSpan > 0 ? Math.min(rawSpan, 600) : 2;
  get('efx-tl-span').textContent = `总长 ${span.toFixed(2)}s`;

  const step = Math.max(span > 6 ? 1 : span > 2.5 ? 0.5 : 0.25, span / 24);
  for (let t = 0; t <= span + 0.001; t += step) {
    const tick = document.createElement('div');
    tick.className = 'efx-tl-tick';
    tick.style.left = `${(t / span) * 100}%`;
    tick.textContent = `${t.toFixed(step < 0.5 ? 2 : 1)}s`;
    ruler.append(tick);
  }
  ruler.onclick = (e) => {
    const rect = ruler.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const t = ratio * span;
    lastTime = t;
    sendControl('seek', t);
    updatePlayhead();
  };

  const emitters = summarizeEmitters(doc);
  for (const em of emitters) {
    const row = document.createElement('div');
    row.className = 'efx-tl-row';
    if (em.index === selectedIndex) row.classList.add('selected');
    if (!em.enabled || (soloIndices.size > 0 && !soloIndices.has(em.index))) {
      row.classList.add('hidden-layer');
    }

    const label = document.createElement('div');
    label.className = 'efx-tl-name';
    label.textContent = em.name;
    label.title = em.name;
    label.onclick = () => {
      selectedIndex = em.index;
      renderAll();
    };

    const lane = document.createElement('div');
    lane.className = 'efx-tl-lane';

    const bar = document.createElement('div');
    bar.className = `efx-tl-bar ${em.kind}`;
    const leftPct = (em.delay / span) * 100;
    const widthPct = Math.max(2, (em.duration / span) * 100);
    bar.style.left = `${leftPct}%`;
    bar.style.width = `${Math.min(100 - leftPct, widthPct)}%`;
    bar.textContent = em.loops === 0 ? `${em.duration.toFixed(2)}s ∞` : `${em.duration.toFixed(2)}s`;

    const handle = document.createElement('div');
    handle.className = 'efx-tl-handle';
    bar.append(handle);

    const startDrag = (mode: 'move' | 'resize', ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      selectedIndex = em.index;
      const laneRect = lane.getBoundingClientRect();
      const originX = ev.clientX;
      const origDelay = em.delay;
      const origDur = em.duration;
      let pushed = false;
      const onMove = (mv: MouseEvent) => {
        const dt = ((mv.clientX - originX) / Math.max(1, laneRect.width)) * span;
        if (!pushed && Math.abs(dt) > 0.005) {
          pushUndo();
          pushed = true;
        }
        if (!pushed) return;
        if (mode === 'move') {
          const nextDelay = Math.max(0, Number((origDelay + dt).toFixed(3)));
          updateEmitterRequired(doc!, em.index, { delay: nextDelay });
          bar.style.left = `${(nextDelay / span) * 100}%`;
        } else {
          const nextDur = Math.max(0.05, Number((origDur + dt).toFixed(3)));
          updateEmitterRequired(doc!, em.index, { duration: nextDur });
          bar.style.width = `${Math.max(2, (nextDur / span) * 100)}%`;
          bar.firstChild!.textContent =
            em.loops === 0 ? `${nextDur.toFixed(2)}s ∞` : `${nextDur.toFixed(2)}s`;
        }
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        if (pushed) {
          renderAll();
          scheduleHotReload();
        } else {
          renderAll();
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };

    bar.onmousedown = (ev) => startDrag(ev.target === handle ? 'resize' : 'move', ev);
    lane.append(bar);

    for (const b of em.bursts) {
      const diamond = document.createElement('span');
      diamond.className = 'efx-tl-burst';
      diamond.style.left = `${((em.delay + b.time) / span) * 100}%`;
      diamond.title = `Burst ×${b.count} @ ${(em.delay + b.time).toFixed(2)}s`;
      lane.append(diamond);
    }

    row.append(label, lane);
    tracks.append(row);
  }

  const playhead = document.createElement('div');
  playhead.className = 'efx-playhead';
  tracks.append(playhead);
  updatePlayhead();
}

function resolveFileCaseInsensitive(ref: string): string | undefined {
  if (!ref) return undefined;
  const clean = ref.replace(/\\/g, '/').replace(/^\.\//, '');
  if (bundleFiles.has(clean)) return clean;
  const lower = clean.toLowerCase();
  for (const k of bundleFiles.keys()) {
    if (k.toLowerCase() === lower) return k;
  }
  return undefined;
}

function findMaterialResources(materialRef: string): {
  materialKey?: string;
  shaderKey?: string;
  textureKeys: string[];
} {
  const materialKey = resolveFileCaseInsensitive(materialRef);
  if (!materialKey) return { textureKeys: [] };
  const matText = decoder.decode(bundleFiles.get(materialKey)!);
  const shaderMatch = matText.match(/<surfaceshader\b[^>]*\bname=["']([^"']+)["']/i);
  const shaderKey = shaderMatch ? resolveFileCaseInsensitive(shaderMatch[1]) : undefined;
  const textureKeys: string[] = [];
  for (const tagMatch of matText.matchAll(/<(?:texture|surfacetexture)\b([^>]*)>/gi)) {
    const attrs = tagMatch[1] || '';
    const texAttr = attrs.match(/\btexture=["']([^"']+)["']/i);
    const nameAttr = attrs.match(/\bname=["']([^"']+)["']/i);
    const candidate = texAttr?.[1] || nameAttr?.[1];
    const tk = candidate ? resolveFileCaseInsensitive(candidate) : undefined;
    if (tk && !textureKeys.includes(tk)) textureKeys.push(tk);
  }
  return { materialKey, shaderKey, textureKeys };
}

function mkNumInput(
  label: string,
  val: number,
  step: number,
  onChange: (next: number) => void
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'efx-field';
  const lbl = document.createElement('label');
  lbl.textContent = label;
  const inp = document.createElement('input');
  inp.type = 'number';
  inp.step = String(step);
  inp.value = String(Number(val.toFixed(4)));
  inp.onchange = () => {
    const n = Number(inp.value);
    if (Number.isFinite(n)) onChange(n);
  };
  wrap.append(lbl, inp);
  return wrap;
}

function mkCard(title: string, open = true): { card: HTMLDetailsElement; body: HTMLDivElement } {
  const card = document.createElement('details');
  card.className = 'efx-card';
  card.open = open;
  const sum = document.createElement('summary');
  sum.textContent = title;
  const body = document.createElement('div');
  body.className = 'efx-card-body';
  card.append(sum, body);
  return { card, body };
}

const MAX_SWAP_IMAGE_BYTES = 8 * 1024 * 1024;

function collectResourceUsage(emitters: CascadeEmitterSummary[]): {
  shaderUsers: Map<string, number[]>;
  textureUsers: Map<string, number[]>;
} {
  const shaderUsers = new Map<string, number[]>();
  const textureUsers = new Map<string, number[]>();
  for (const em of emitters) {
    const res = findMaterialResources(em.material);
    if (res.shaderKey) {
      const list = shaderUsers.get(res.shaderKey) || [];
      if (!list.includes(em.index)) list.push(em.index);
      shaderUsers.set(res.shaderKey, list);
    }
    for (const tk of res.textureKeys) {
      const list = textureUsers.get(tk) || [];
      if (!list.includes(em.index)) list.push(em.index);
      textureUsers.set(tk, list);
    }
  }
  return { shaderUsers, textureUsers };
}

async function encodeImageForTargetExt(file: File, targetExt: string): Promise<Uint8Array> {
  const targetMime =
    targetExt === 'jpg' || targetExt === 'jpeg'
      ? 'image/jpeg'
      : targetExt === 'webp'
        ? 'image/webp'
        : 'image/png';
  const fileExt = file.name.split('.').pop()?.toLowerCase() || '';
  const sameFormat =
    file.type === targetMime ||
    (targetMime === 'image/png' && fileExt === 'png') ||
    (targetMime === 'image/jpeg' && (fileExt === 'jpg' || fileExt === 'jpeg')) ||
    (targetMime === 'image/webp' && fileExt === 'webp');

  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width > 4096 || bitmap.height > 4096) {
      throw new Error('替换图片尺寸不得超过 4096×4096');
    }
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (sameFormat) return new Uint8Array(await file.arrayBuffer());
      throw new Error('浏览器无法转码该图片格式，请上传与原槽位同格式的图片');
    }
    ctx.drawImage(bitmap, 0, 0);
    // Premultiply transparent pixels so straight-alpha PNGs work cleanly with official Maker shaders that sample `.r` masks.
    // Re-encode whenever any pixel has alpha < 255 (even fully transparent pixels), because canvas drawImage clears alpha=0 RGB to 0
    // whereas the raw input PNG may still store white RGB (255,255,255) under alpha=0.
    let hasTransparency = false;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = imgData.data;
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3];
      if (a < 255) {
        hasTransparency = true;
        const f = a / 255;
        px[i] = Math.round(px[i] * f);
        px[i + 1] = Math.round(px[i + 1] * f);
        px[i + 2] = Math.round(px[i + 2] * f);
      }
    }
    if (sameFormat && !hasTransparency) {
      return new Uint8Array(await file.arrayBuffer());
    }
    if (hasTransparency) {
      ctx.putImageData(imgData, 0, 0);
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, targetMime, 0.94)
    );
    if (!blob) throw new Error('图片格式转码失败');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

async function replaceTextureWithFile(texKey: string, file: File): Promise<void> {
  if (!doc || !currentMeta) return;
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
    setStatus('仅支持 PNG / JPG / WebP 图片替换');
    return;
  }
  if (file.size > MAX_SWAP_IMAGE_BYTES) {
    setStatus('替换图片大小不能超过 8 MB');
    return;
  }
  const targetDocId = currentMeta.id;
  const startVersion = editVersion;
  const opSeq = ++texSwapSeq;
  const targetExt = texKey.split('.').pop()?.toLowerCase() || 'png';
  setStatus(`正在读取并校验图片 ${file.name}…`);
  let buf: Uint8Array;
  try {
    buf = await encodeImageForTargetExt(file, targetExt);
  } catch (err) {
    setStatus('替换贴图失败：' + (err as Error).message);
    return;
  }
  if (
    !doc ||
    currentMeta?.id !== targetDocId ||
    editVersion !== startVersion ||
    !bundleFiles.has(texKey) ||
    opSeq !== texSwapSeq
  ) {
    setStatus('读图期间文档状态已变化，已取消本次贴图替换');
    return;
  }
  pushUndo();
  bundleFiles.set(texKey, buf);
  renderAll();
  scheduleHotReload();
  setStatus(`已替换贴图 ${texKey.split('/').pop()}（实时热重载）`);
}

function makeTextureSlotCard(
  texKey: string,
  userIndices: number[],
  emitters: ReturnType<typeof summarizeEmitters>
): HTMLElement {
  const box = document.createElement('div');
  box.className = 'efx-tex-preview';
  const raw = bundleFiles.get(texKey)!;
  const orig = originalTextureBytes.get(texKey);
  const replaced = Boolean(orig && !bytesEqual(raw, orig));
  const ext = texKey.split('.').pop()?.toLowerCase() || 'png';
  const mime =
    ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  const blobUrl = URL.createObjectURL(new Blob([new Uint8Array(raw)], { type: mime }));
  previewObjectUrls.push(blobUrl);

  const img = document.createElement('img');
  img.src = blobUrl;
  img.alt = texKey;

  const meta = document.createElement('div');
  meta.className = 'efx-tex-meta';
  const topRow = document.createElement('div');
  topRow.className = 'efx-inline-row';
  const code = document.createElement('code');
  code.textContent = texKey.split('/').pop() || texKey;
  code.title = texKey;
  topRow.append(code);
  if (replaced) {
    const tag = document.createElement('span');
    tag.className = 'efx-tex-badge';
    tag.textContent = '已替换';
    topRow.append(tag);
  }

  const sub = document.createElement('span');
  sub.className = 'efx-muted';
  const layerNames = userIndices
    .map((idx) => emitters[idx]?.name)
    .filter((name): name is string => Boolean(name));
  const previewNames =
    layerNames.length <= 2
      ? layerNames.join('、')
      : `${layerNames.slice(0, 2).join('、')} 等`;
  sub.textContent =
    userIndices.length > 0
      ? `影响 ${userIndices.length} 层（${previewNames}）· 可拖入替换`
      : '包内备用贴图 · 可拖入替换';
  if (layerNames.length > 0) sub.title = `关联图层：${layerNames.join(', ')}`;

  const btnRow = document.createElement('div');
  btnRow.className = 'efx-inline-row';
  const swapBtn = document.createElement('button');
  swapBtn.textContent = '替换贴图';
  const fileInp = document.createElement('input');
  fileInp.type = 'file';
  fileInp.accept = 'image/png,image/jpeg,image/webp';
  fileInp.hidden = true;
  swapBtn.onclick = () => fileInp.click();
  fileInp.onchange = async () => {
    const f = fileInp.files?.[0];
    fileInp.value = '';
    if (f) await replaceTextureWithFile(texKey, f);
  };
  btnRow.append(swapBtn, fileInp);

  if (replaced && orig) {
    const resetBtn = document.createElement('button');
    resetBtn.textContent = '重置';
    resetBtn.title = '恢复刚加载时的原始贴图';
    resetBtn.onclick = () => {
      pushUndo();
      bundleFiles.set(texKey, new Uint8Array(orig));
      renderAll();
      scheduleHotReload();
      setStatus(`已重置贴图 ${texKey.split('/').pop()}`);
    };
    btnRow.append(resetBtn);
  }

  if (userIndices.length > 0) {
    const jumpBtn = document.createElement('button');
    jumpBtn.textContent = '定位层';
    jumpBtn.title = '跳转到使用该贴图的图层';
    jumpBtn.onclick = () => {
      const next = userIndices.find((i) => i > selectedIndex) ?? userIndices[0];
      selectedIndex = next;
      renderAll();
    };
    btnRow.append(jumpBtn);
  }

  box.ondragover = (e) => {
    e.preventDefault();
    box.classList.add('drag-over');
  };
  box.ondragleave = () => box.classList.remove('drag-over');
  box.ondrop = (e) => {
    e.preventDefault();
    box.classList.remove('drag-over');
    const f = e.dataTransfer?.files?.[0];
    if (f) void replaceTextureWithFile(texKey, f);
  };

  meta.append(topRow, sub, btnRow);
  box.append(img, meta);
  return box;
}

function renderTextureSlots(
  textureUsers: Map<string, number[]>,
  emitters: ReturnType<typeof summarizeEmitters>
): void {
  const host = get('efx-tex-slots');
  host.replaceChildren();
  if (!doc || textureUsers.size === 0) {
    const empty = document.createElement('p');
    empty.className = 'efx-muted';
    empty.textContent = doc
      ? '当前粒子未引用图片贴图（全为程序化 Shader / 模型层），可通过改色、缩放或图层显隐调整效果。'
      : '加载粒子后将自动列出全部贴图槽。';
    host.append(empty);
    return;
  }
  const sorted = [...textureUsers.entries()].sort((a, b) => b[1].length - a[1].length);
  const texturedLayers = new Set<number>();
  for (const [texKey, users] of sorted) {
    if (!bundleFiles.has(texKey)) continue;
    for (const u of users) texturedLayers.add(u);
    host.append(makeTextureSlotCard(texKey, users, emitters));
  }
  const nonTexturedCount = emitters.length - texturedLayers.size;
  if (nonTexturedCount > 0) {
    const note = document.createElement('p');
    note.className = 'efx-muted';
    note.textContent = `另有 ${nonTexturedCount} 个纯模型 / 程序化 Shader 层不采贴图，可通过改色、缩放或显隐调整。`;
    host.append(note);
  }
}

function renderInspector(): void {
  const scrollBox = document.querySelector('.efx-inspector-scroll') as HTMLElement | null;
  const savedScrollTop = scrollBox ? scrollBox.scrollTop : 0;
  clearPreviewUrls();
  const host = get('efx-inspector-body');
  host.replaceChildren();
  if (!doc) {
    renderTextureSlots(new Map(), []);
    get('efx-inspector-tag').textContent = '未选中';
    return;
  }
  const emitters = summarizeEmitters(doc);
  const { shaderUsers, textureUsers } = collectResourceUsage(emitters);
  renderTextureSlots(textureUsers, emitters);

  const em = emitters[selectedIndex];
  if (!em) {
    get('efx-inspector-tag').textContent = '未选中';
    return;
  }
  get('efx-inspector-tag').textContent = `#${em.index + 1} ${em.name}`;

  // 1. Basic & Transform (collapsed by default to surface Color & Material first)
  const basic = mkCard('图层基础与空间变换', false);
  const nameRow = document.createElement('div');
  nameRow.className = 'efx-inline-row';
  const nameInp = document.createElement('input');
  nameInp.value = em.name;
  nameInp.maxLength = 64;
  nameInp.setAttribute('aria-label', '图层名称');
  nameInp.onchange = () => {
    pushUndo();
    renameEmitter(doc!, em.index, nameInp.value);
    renderAll();
    scheduleHotReload();
  };
  const enLbl = document.createElement('label');
  enLbl.className = 'efx-check-row';
  const enChk = document.createElement('input');
  enChk.type = 'checkbox';
  enChk.checked = em.enabled;
  enChk.onchange = () => {
    pushUndo();
    setEmitterEnabled(doc!, em.index, enChk.checked);
    renderAll();
    scheduleHotReload();
  };
  enLbl.append(enChk, document.createTextNode('启用'));
  nameRow.append(nameInp, enLbl);
  basic.body.append(nameRow);

  const originGrid = document.createElement('div');
  originGrid.className = 'efx-field-grid';
  (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
    originGrid.append(
      mkNumInput(`位置 ${axis}`, em.origin[i], 0.05, (v) => {
        pushUndo();
        const next: [number, number, number] = [...em.origin];
        next[i] = v;
        updateEmitterRequired(doc!, em.index, { origin: next });
        renderAll();
        scheduleHotReload();
      })
    );
  });
  const rotGrid = document.createElement('div');
  rotGrid.className = 'efx-field-grid';
  (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
    rotGrid.append(
      mkNumInput(`旋转 ${axis}°`, em.rotation[i], 5, (v) => {
        pushUndo();
        const next: [number, number, number] = [...em.rotation];
        next[i] = v;
        updateEmitterRequired(doc!, em.index, { rotation: next });
        renderAll();
        scheduleHotReload();
      })
    );
  });
  const spaceRow = document.createElement('div');
  spaceRow.className = 'efx-field-grid two';
  const alignField = document.createElement('div');
  alignField.className = 'efx-field';
  const alignLbl = document.createElement('label');
  alignLbl.textContent = '朝向模式';
  const alignSel = document.createElement('select');
  for (const mode of ['Square', 'Rectangle', 'Velocity', 'TypeSpecific']) {
    alignSel.append(new Option(mode, mode));
  }
  if (![...alignSel.options].some((o) => o.value === em.screenAlignment)) {
    alignSel.append(new Option(em.screenAlignment, em.screenAlignment));
  }
  alignSel.value = em.screenAlignment;
  alignSel.onchange = () => {
    pushUndo();
    updateEmitterRequired(doc!, em.index, { screenAlignment: alignSel.value });
    scheduleHotReload();
  };
  alignField.append(alignLbl, alignSel);

  const localField = document.createElement('div');
  localField.className = 'efx-field';
  const localLbl = document.createElement('label');
  localLbl.textContent = '坐标系';
  const localSel = document.createElement('select');
  localSel.append(new Option('本地空间', 'true'), new Option('世界空间', 'false'));
  localSel.value = String(em.useLocalSpace);
  localSel.onchange = () => {
    pushUndo();
    updateEmitterRequired(doc!, em.index, { useLocalSpace: localSel.value === 'true' });
    scheduleHotReload();
  };
  localField.append(localLbl, localSel);
  spaceRow.append(alignField, localField);
  basic.body.append(originGrid, rotGrid, spaceRow);
  host.append(basic.card);

  // 2. Timing & Spawn
  const spawn = mkCard('时序与发射（Spawn / Burst）', false);
  const timeGrid = document.createElement('div');
  timeGrid.className = 'efx-field-grid';
  timeGrid.append(
    mkNumInput('延迟 (s)', em.delay, 0.02, (v) => {
      pushUndo();
      updateEmitterRequired(doc!, em.index, { delay: Math.max(0, v) });
      renderAll();
      scheduleHotReload();
    }),
    mkNumInput('时长 (s)', em.duration, 0.05, (v) => {
      pushUndo();
      updateEmitterRequired(doc!, em.index, { duration: Math.max(0.05, v) });
      renderAll();
      scheduleHotReload();
    }),
    mkNumInput('循环(0=∞)', em.loops, 1, (v) => {
      pushUndo();
      updateEmitterRequired(doc!, em.index, { loops: Math.max(0, Math.round(v)) });
      renderAll();
      scheduleHotReload();
    })
  );
  const rateGrid = document.createElement('div');
  rateGrid.className = 'efx-field-grid two';
  rateGrid.append(
    mkNumInput('发射率 Rate', em.spawnRate ?? 0, 1, (v) => {
      pushUndo();
      setEmitterSpawnRate(doc!, em.index, Math.max(0, v));
      renderAll();
      scheduleHotReload();
    }),
    mkNumInput('生命 Lifetime', em.lifetime ?? 0.5, 0.05, (v) => {
      pushUndo();
      setEmitterLifetime(doc!, em.index, Math.max(0.05, v));
      renderAll();
      scheduleHotReload();
    })
  );
  spawn.body.append(timeGrid, rateGrid);

  // Bursts list
  const burstHead = document.createElement('div');
  burstHead.className = 'efx-inline-row';
  const bLbl = document.createElement('span');
  bLbl.className = 'efx-muted';
  bLbl.textContent = `爆发点 Burst (${em.bursts.length})`;
  const addBurstBtn = document.createElement('button');
  addBurstBtn.textContent = '＋ 添加爆发';
  addBurstBtn.onclick = () => {
    pushUndo();
    const next: CascadeBurst[] = [...em.bursts, { count: 5, time: 0 }];
    setEmitterBursts(doc!, em.index, next);
    renderAll();
    scheduleHotReload();
  };
  burstHead.append(bLbl, addBurstBtn);
  spawn.body.append(burstHead);

  em.bursts.forEach((b, bIdx) => {
    const bRow = document.createElement('div');
    bRow.className = 'efx-burst-row';
    const cInp = document.createElement('input');
    cInp.type = 'number';
    cInp.min = '0';
    cInp.step = '1';
    cInp.value = String(b.count);
    cInp.title = '爆发数量 count';
    cInp.onchange = () => {
      pushUndo();
      const next = em.bursts.map((item, idx) =>
        idx === bIdx ? { ...item, count: Math.max(0, Math.round(Number(cInp.value) || 0)) } : item
      );
      setEmitterBursts(doc!, em.index, next);
      renderAll();
      scheduleHotReload();
    };
    const tInp = document.createElement('input');
    tInp.type = 'number';
    tInp.min = '0';
    tInp.step = '0.02';
    tInp.value = String(b.time);
    tInp.title = '爆发时间 time (s)';
    tInp.onchange = () => {
      pushUndo();
      const next = em.bursts.map((item, idx) =>
        idx === bIdx ? { ...item, time: Math.max(0, Number(tInp.value) || 0) } : item
      );
      setEmitterBursts(doc!, em.index, next);
      renderAll();
      scheduleHotReload();
    };
    const delB = document.createElement('button');
    delB.textContent = '✕';
    delB.title = '移除该爆发点';
    delB.onclick = () => {
      pushUndo();
      setEmitterBursts(
        doc!,
        em.index,
        em.bursts.filter((_, idx) => idx !== bIdx)
      );
      renderAll();
      scheduleHotReload();
    };
    const cWrap = document.createElement('div');
    cWrap.className = 'efx-burst-field';
    const cLbl = document.createElement('label');
    cLbl.textContent = '数量';
    cWrap.append(cLbl, cInp);
    const tWrap = document.createElement('div');
    tWrap.className = 'efx-burst-field';
    const tLbl = document.createElement('label');
    tLbl.textContent = '时间(s)';
    tWrap.append(tLbl, tInp);
    bRow.append(cWrap, tWrap, delB);
    spawn.body.append(bRow);
  });
  host.append(spawn.card);

  // 3. Size & Dynamics
  const dyn = mkCard('尺寸与运动（Size / Velocity / Gravity）', false);
  if (em.startSize) {
    const sizeGrid = document.createElement('div');
    sizeGrid.className = 'efx-field-grid';
    (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
      sizeGrid.append(
        mkNumInput(`尺寸 ${axis}`, em.startSize![i], 0.05, (v) => {
          pushUndo();
          const next: [number, number, number] = [...em.startSize!];
          next[i] = Math.max(0.001, v);
          setEmitterStartSize(doc!, em.index, next);
          renderAll();
          scheduleHotReload();
        })
      );
    });
    dyn.body.append(sizeGrid);
  }
  const scaleRow = document.createElement('div');
  scaleRow.className = 'efx-inline-row';
  const sLbl = document.createElement('span');
  sLbl.className = 'efx-mini-label';
  sLbl.textContent = '快捷缩放';
  scaleRow.append(sLbl);
  for (const [label, factor] of [
    ['0.75×', 0.75],
    ['1.25×', 1.25],
    ['1.5×', 1.5],
  ] as const) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      pushUndo();
      scaleEmitterSize(doc!, em.index, factor);
      renderAll();
      scheduleHotReload();
    };
    scaleRow.append(b);
  }
  const velRow = document.createElement('div');
  velRow.className = 'efx-inline-row';
  const vLbl = document.createElement('span');
  vLbl.className = 'efx-mini-label';
  vLbl.textContent = '速度倍率';
  velRow.append(vLbl);
  for (const [label, factor] of [
    ['0.7×', 0.7],
    ['1.4×', 1.4],
  ] as const) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      pushUndo();
      scaleEmitterVelocity(doc!, em.index, factor);
      renderAll();
      scheduleHotReload();
    };
    velRow.append(b);
  }
  const acc = em.acceleration ?? [0, 0, 0];
  const accGrid = document.createElement('div');
  accGrid.className = 'efx-field-grid';
  (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
    accGrid.append(
      mkNumInput(`加速度 ${axis}`, acc[i], 0.2, (v) => {
        pushUndo();
        const next: [number, number, number] = [...acc];
        next[i] = v;
        setEmitterAcceleration(doc!, em.index, next);
        renderAll();
        scheduleHotReload();
      })
    );
  });
  dyn.body.append(scaleRow, velRow, accGrid);
  host.append(dyn.card);

  // 4. ColorOverLife
  const col = mkCard('颜色与透明度曲线（ColorOverLife）', true);
  const tintRow = document.createElement('div');
  tintRow.className = 'efx-inline-row';
  const layerTint = document.createElement('input');
  layerTint.type = 'color';
  layerTint.value =
    em.colorPoints[0] ? rgbToHex(em.colorPoints[0].r, em.colorPoints[0].g, em.colorPoints[0].b) : '#59c7ff';
  const tintBtn = document.createElement('button');
  tintBtn.className = 'primary-soft';
  tintBtn.textContent = '单层一键染色';
  tintBtn.onclick = () => {
    pushUndo();
    tintEmitterColor(doc!, em.index, hexToRgb(layerTint.value), 0.9);
    renderAll();
    scheduleHotReload();
  };
  tintRow.append(layerTint, tintBtn);
  col.body.append(tintRow);

  if (em.colorPoints.length > 0) {
    em.colorPoints.forEach((pt, pIdx) => {
      const cRow = document.createElement('div');
      cRow.className = 'efx-color-row';
      const tLbl = document.createElement('span');
      tLbl.className = 'efx-muted';
      tLbl.textContent = `t=${pt.inVal.toFixed(2)}`;
      const cInp = document.createElement('input');
      cInp.type = 'color';
      cInp.value = rgbToHex(pt.r, pt.g, pt.b);
      cInp.onchange = () => {
        pushUndo();
        const [r, g, b] = hexToRgb(cInp.value);
        const next = em.colorPoints.map((item, idx) => (idx === pIdx ? { ...item, r, g, b } : item));
        setEmitterColorCurve(doc!, em.index, next);
        renderAll();
        scheduleHotReload();
      };
      const alphaPt = em.alphaPoints[pIdx];
      const aSlider = document.createElement('input');
      aSlider.type = 'range';
      aSlider.min = '0';
      aSlider.max = '1';
      aSlider.step = '0.02';
      aSlider.value = String(alphaPt ? alphaPt.a : 1);
      aSlider.disabled = !alphaPt;
      const aVal = document.createElement('span');
      aVal.className = 'efx-muted';
      aVal.textContent = alphaPt ? `${Math.round(alphaPt.a * 100)}%` : '—';
      if (alphaPt) {
        aSlider.onchange = () => {
          pushUndo();
          const nextA = em.alphaPoints.map((item, idx) =>
            idx === pIdx ? { ...item, a: Number(aSlider.value) } : item
          );
          setEmitterColorCurve(doc!, em.index, em.colorPoints, nextA);
          renderAll();
          scheduleHotReload();
        };
      }
      cRow.append(tLbl, cInp, aSlider, aVal);
      col.body.append(cRow);
    });
  } else {
    const emptyCol = document.createElement('p');
    emptyCol.className = 'efx-muted';
    emptyCol.textContent = '该层未声明 ColorOverLife，点击「单层一键染色」可立即添加颜色曲线。';
    col.body.append(emptyCol);
  }
  host.append(col.card);

  // 5. Material, Shader Blend Mode & Texture Swap
  const matCard = mkCard('材质、Shader 混合与贴图', true);
  const res = findMaterialResources(em.material);
  const info = document.createElement('p');
  info.className = 'efx-muted';
  info.textContent =
    `材质：${em.material || '无'}` +
    (em.mesh ? ` · 模型：${em.mesh}` : '') +
    (res.shaderKey ? ` · Shader：${res.shaderKey}` : '');
  matCard.body.append(info);

  if (res.shaderKey) {
    const shaderText = decoder.decode(bundleFiles.get(res.shaderKey)!);
    const blendMode = detectShaderBlendMode(shaderText);
    const sharedCount = shaderUsers.get(res.shaderKey)?.length ?? 1;
    const blendRow = document.createElement('div');
    blendRow.className = 'efx-inline-row';
    const bTag = document.createElement('span');
    bTag.className = 'efx-mini-label';
    bTag.textContent = '混合模式';
    const addBtn = document.createElement('button');
    addBtn.textContent = '发光叠加 (Add)';
    addBtn.setAttribute('aria-pressed', String(blendMode === 'blend_add'));
    addBtn.onclick = () => {
      pushUndo();
      const next = toggleShaderBlendMode(shaderText, 'blend_add');
      bundleFiles.set(res.shaderKey!, encoder.encode(next));
      renderInspector();
      scheduleHotReload();
      setStatus(`已切换 ${res.shaderKey} 为 blend_add（影响 ${sharedCount} 层）`);
    };
    const mixBtn = document.createElement('button');
    mixBtn.textContent = '透明混合 (Alpha)';
    mixBtn.setAttribute('aria-pressed', String(blendMode === 'blend_mix'));
    mixBtn.onclick = () => {
      pushUndo();
      const next = toggleShaderBlendMode(shaderText, 'blend_mix');
      bundleFiles.set(res.shaderKey!, encoder.encode(next));
      renderInspector();
      scheduleHotReload();
      setStatus(`已切换 ${res.shaderKey} 为 blend_mix（影响 ${sharedCount} 层）`);
    };
    blendRow.append(bTag, addBtn, mixBtn);
    matCard.body.append(blendRow);
    if (sharedCount > 1) {
      const sharedNote = document.createElement('p');
      sharedNote.className = 'efx-muted';
      sharedNote.textContent = `提示：该 Shader 被 ${sharedCount} 个图层共用，切换混合模式会同步影响这些图层。`;
      matCard.body.append(sharedNote);
    }
  }

  for (const texKey of res.textureKeys) {
    if (!bundleFiles.has(texKey)) continue;
    matCard.body.append(makeTextureSlotCard(texKey, textureUsers.get(texKey) ?? [em.index], emitters));
  }

  if (em.moduleTypes.length > 0) {
    const modInfo = document.createElement('p');
    modInfo.className = 'efx-muted';
    modInfo.textContent = `无损保留模块：${em.moduleTypes.join(' · ')}`;
    matCard.body.append(modInfo);
  }
  host.append(matCard.card);
  if (scrollBox) scrollBox.scrollTop = savedScrollTop;
}

function renderAll(): void {
  updateHeaderState();
  renderLayerList();
  renderTimeline();
  renderInspector();
}

function applyGlobalTintWithShaders(hex: string, label: string): void {
  if (!doc) return;
  const rgb = hexToRgb(hex);
  const visible = getVisibleEmitterSet();
  const emitters = summarizeEmitters(doc);
  const { shaderUsers } = collectResourceUsage(emitters);
  pushUndo();
  applyGlobalAdjustments(doc, { tintRgb: rgb, tintStrength: 0.85, targetIndices: visible });
  // Apply reversible ALBEDO tint to shaders used exclusively by visible emitters so Solo tint never leaks to unselected layers.
  const touchedShaders = new Set<string>();
  let skippedSharedShaders = 0;
  const seenShared = new Set<string>();
  emitters.forEach((em) => {
    if (visible && !visible.has(em.index)) return;
    const res = findMaterialResources(em.material);
    if (!res.shaderKey) return;
    const users = shaderUsers.get(res.shaderKey) || [];
    const sharedOutside = visible ? users.some((u) => !visible.has(u)) : false;
    if (sharedOutside) {
      if (!seenShared.has(res.shaderKey)) {
        seenShared.add(res.shaderKey);
        skippedSharedShaders += 1;
      }
      return;
    }
    touchedShaders.add(res.shaderKey);
  });
  for (const sk of touchedShaders) {
    const raw = bundleFiles.get(sk);
    if (!raw) continue;
    const updated = applyShaderAlbedoTint(decoder.decode(raw), rgb, 0.9);
    bundleFiles.set(sk, encoder.encode(updated));
  }
  renderAll();
  scheduleHotReload();
  const skipNote = skippedSharedShaders
    ? `；已跳过 ${skippedSharedShaders} 个与其他层共用的 Shader（避免影响未独显层）`
    : '';
  setStatus(`已将可见层（含 ${touchedShaders.size} 个独立 Shader）染为：${label}${skipNote}`);
}

// Global swatch setup
const swatchHost = get('efx-global-swatches');
for (const sw of SWATCHES) {
  const b = document.createElement('button');
  b.className = 'efx-swatch';
  b.style.background = sw.hex;
  b.title = `一键整体染为：${sw.name}`;
  b.onclick = () => {
    get<HTMLInputElement>('efx-global-color').value = sw.hex;
    applyGlobalTintWithShaders(sw.hex, sw.name);
  };
  swatchHost.append(b);
}
get('efx-apply-tint').onclick = () => {
  const hex = get<HTMLInputElement>('efx-global-color').value;
  applyGlobalTintWithShaders(hex, hex);
};
document.querySelectorAll<HTMLButtonElement>('[data-global-size]').forEach((btn) => {
  btn.onclick = () => {
    if (!doc) return;
    const factor = Number(btn.dataset.globalSize);
    const visible = getVisibleEmitterSet();
    pushUndo();
    applyGlobalAdjustments(doc, { sizeFactor: factor, targetIndices: visible });
    renderAll();
    scheduleHotReload();
    setStatus(`已将全部可见层尺寸缩放 ${factor}×`);
  };
});
document.querySelectorAll<HTMLButtonElement>('[data-global-dur]').forEach((btn) => {
  btn.onclick = () => {
    if (!doc) return;
    const factor = Number(btn.dataset.globalDur);
    const visible = getVisibleEmitterSet();
    pushUndo();
    applyGlobalAdjustments(doc, { durationFactor: factor, targetIndices: visible });
    renderAll();
    scheduleHotReload();
    setStatus(`已将全部可见层节奏缩放 ${factor}×`);
  };
});

// Topbar & Playback actions
get('efx-play').onclick = () => sendControl('togglePlay');
get('efx-replay').onclick = () => sendControl('replay');
get('efx-loop').onclick = () => {
  const btn = get('efx-loop');
  const next = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(next));
  sendControl('setLoop', Number(next));
};
get<HTMLSelectElement>('efx-speed').onchange = (e) =>
  sendControl('setSpeed', Number((e.target as HTMLSelectElement).value));
get<HTMLSelectElement>('efx-camera').onchange = (e) =>
  sendControl('setCamera', Number((e.target as HTMLSelectElement).value));
get<HTMLInputElement>('efx-seek').oninput = (e) =>
  sendControl('seek', Number((e.target as HTMLInputElement).value));
get('efx-log').onclick = () => sendViewer({ type: 'toggleLog' });

get('efx-layer-filter').oninput = () => renderLayerList();
get('efx-show-all').onclick = () => {
  if (!doc) return;
  pushUndo();
  summarizeEmitters(doc).forEach((em) => setEmitterEnabled(doc!, em.index, true));
  soloIndices.clear();
  renderAll();
  scheduleHotReload();
  setStatus('已显示全部图层');
};
get('efx-clear-solo').onclick = () => {
  soloIndices.clear();
  renderAll();
  scheduleHotReload();
  setStatus('已退出独显模式');
};
get('efx-dup-layer').onclick = () => {
  if (!doc) return;
  pushUndo();
  const baseIdx = selectedIndex;
  const nextIdx = duplicateEmitter(doc, baseIdx);
  if (nextIdx >= 0) {
    const shifted = new Set<number>();
    for (const s of soloIndices) {
      shifted.add(s > baseIdx ? s + 1 : s);
    }
    soloIndices = shifted;
    selectedIndex = nextIdx;
  }
  renderAll();
  scheduleHotReload();
  setStatus('已复制当前选中图层');
};

get('efx-undo').onclick = () => {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(captureSnapshot());
  applySnapshot(prev);
  setStatus('已撤销');
};
get('efx-redo').onclick = () => {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(captureSnapshot());
  applySnapshot(next);
  setStatus('已重做');
};
get('efx-reset').onclick = () => {
  if (!initialSnapshot) return;
  pushUndo();
  applySnapshot(initialSnapshot);
  setStatus('已还原到初始状态');
};

window.addEventListener('keydown', (e) => {
  const target = e.target;
  const editingText =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable);
  const hasOpenDialog = Boolean(document.querySelector('dialog[open]'));
  const key = e.key.toLowerCase();

  if (key === 'escape') {
    closeMoreMenu();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && key === 'z') {
    if (editingText || hasOpenDialog) return;
    e.preventDefault();
    if (e.shiftKey) get('efx-redo').click();
    else get('efx-undo').click();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && key === 's') {
    if (!doc || hasOpenDialog) return;
    e.preventDefault();
    get('efx-save-btn').click();
    return;
  }
  if (editingText || hasOpenDialog || !doc || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    get('efx-play').click();
  } else if (key === 'r') {
    e.preventDefault();
    get('efx-replay').click();
  }
});

function closeMoreMenu(): void {
  const menu = document.getElementById('efx-more-menu') as HTMLDetailsElement | null;
  if (menu) menu.open = false;
}

function downloadCurrentZip(): void {
  if (!doc || !currentMeta) return;
  syncEntryXmlToBundle();
  const filesObj: Record<string, Uint8Array> = {};
  for (const [k, v] of bundleFiles) filesObj[k] = v;
  const zipped = zipSync(filesObj, { level: 0 });
  const url = URL.createObjectURL(new Blob([new Uint8Array(zipped)], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${currentMeta.slug || currentMeta.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('已导出完整 .effect 资源包 (.zip)');
}

// Download ZIP
get('efx-download-zip').onclick = () => {
  closeMoreMenu();
  downloadCurrentZip();
};

// Open local .effect or .zip
async function parseLocalFileToBundle(file: File): Promise<LoadedBundlePayload> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.name.toLowerCase().endsWith('.zip')) {
    const entries = unzipSync(bytes);
    const names = Object.keys(entries).filter((k) => !k.endsWith('/'));
    const entry = names.find((k) => k.toLowerCase().endsWith('.effect'));
    if (!entry) throw new Error('ZIP 中未找到 .effect 文件');
    return {
      id: 'local-' + Date.now(),
      name: file.name.replace(/\.zip$/i, ''),
      source: 'local',
      entry,
      duration: 0,
      files: names.map((k) => ({ path: k, data: bytesToBase64(entries[k]) })),
    };
  }
  return {
    id: 'local-' + Date.now(),
    name: file.name,
    source: 'local',
    entry: file.name,
    duration: 0,
    files: [{ path: file.name, data: bytesToBase64(bytes) }],
  };
}

get('efx-open-file').onclick = () => {
  closeMoreMenu();
  get<HTMLInputElement>('efx-file-input').click();
};
get<HTMLInputElement>('efx-file-input').onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  try {
    loadBundle(await parseLocalFileToBundle(f));
  } catch (err) {
    setStatus('打开文件失败：' + (err as Error).message);
  }
  (e.target as HTMLInputElement).value = '';
};

// XML Modal
const xmlDialog = get<HTMLDialogElement>('efx-xml-dialog');
get('efx-xml-btn').onclick = () => {
  closeMoreMenu();
  if (!doc) return;
  get<HTMLTextAreaElement>('efx-xml-text').value = serializeCascadeDoc(doc);
  get('efx-xml-status').textContent = '';
  xmlDialog.showModal();
};
get('efx-xml-close').onclick = () => xmlDialog.close();
get('efx-xml-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(get<HTMLTextAreaElement>('efx-xml-text').value);
    get('efx-xml-status').textContent = '已复制到剪贴板';
  } catch {
    get('efx-xml-status').textContent = '请手动全选复制';
  }
};
get('efx-xml-apply').onclick = () => {
  try {
    const raw = get<HTMLTextAreaElement>('efx-xml-text').value;
    const parsed = parseCascadeDoc(raw);
    pushUndo();
    doc = parsed;
    selectedIndex = Math.max(0, Math.min(selectedIndex, summarizeEmitters(parsed).length - 1));
    renderAll();
    scheduleHotReload();
    xmlDialog.close();
    setStatus('已应用 XML 源码修改并热重载');
  } catch (err) {
    get('efx-xml-status').textContent = 'XML 解析错误：' + (err as Error).message;
  }
};

const SLUG_VALID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const RESERVED_SLUGS = /^(con|prn|aux|nul|com\d|lpt\d)$/;
let savingEffect = false;

function computeEffectiveSaveEntry(): string {
  const entry = currentMeta?.entry || 'effect.effect';
  const slash = entry.lastIndexOf('/');
  if (slash <= 0) return entry;
  const prefix = entry.slice(0, slash + 1);
  for (const key of bundleFiles.keys()) {
    if (!key.startsWith(prefix)) return entry;
  }
  return entry.slice(prefix.length);
}

function updateSaveSlugPreview(): void {
  const slug = get<HTMLInputElement>('efx-save-slug').value.trim();
  const preview = get('efx-save-path-preview');
  const saveBtn = get<HTMLButtonElement>('efx-do-save-as');
  const effectiveEntry = computeEffectiveSaveEntry();
  if (!PROJECT_KEY) {
    saveBtn.disabled = true;
    return;
  }
  if (!slug || !SLUG_VALID_RE.test(slug) || RESERVED_SLUGS.test(slug)) {
    preview.textContent = '目录名限 1–64 位小写字母、数字与中间短横线（如 frost-slash-red），不可用系统保留名。';
    saveBtn.disabled = true;
    return;
  }
  preview.textContent = `将写入 assets/particle/${slug}/${effectiveEntry}（自动重写相对路径，不覆盖原粒子）。`;
  saveBtn.disabled = savingEffect;
}

get<HTMLInputElement>('efx-save-slug').addEventListener('input', updateSaveSlugPreview);
get<HTMLInputElement>('efx-save-slug').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !savingEffect && !get<HTMLButtonElement>('efx-do-save-as').disabled) {
    e.preventDefault();
    void executeSaveAs();
  }
});

// Save to Project Modal (v1: safe save-as only; reloads saved copy cleanly)
const saveDialog = get<HTMLDialogElement>('efx-save-dialog');
get('efx-save-btn').onclick = () => {
  if (!doc || !currentMeta) return;
  const emitters = summarizeEmitters(doc);
  const hiddenCount = emitters.filter((e) => !e.enabled).length;
  get('efx-save-summary').textContent = `当前粒子「${currentMeta.name}」 · 共 ${emitters.length} 个图层${hiddenCount ? `（含 ${hiddenCount} 个隐藏层）` : ''}`;
  get('efx-no-project-box').hidden = Boolean(PROJECT_KEY);
  get('efx-save-as-box').hidden = !PROJECT_KEY;
  const slugInp = get<HTMLInputElement>('efx-save-slug');
  const suggested = (currentMeta.slug || currentMeta.entry.replace(/\.effect$/i, ''))
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  slugInp.value = `${suggested || 'custom-effect'}-edit`;
  updateSaveSlugPreview();
  get('efx-save-status').textContent = '';
  saveDialog.showModal();
  if (PROJECT_KEY) {
    slugInp.focus();
    slugInp.select();
  }
};
get('efx-save-close').onclick = () => saveDialog.close();
get('efx-save-export-zip').onclick = () => {
  downloadCurrentZip();
  get('efx-save-status').textContent = '已导出 ZIP 备份，切换项目后可通过「更多 → 打开本地」导入保存。';
};

async function reloadSavedProjectParticle(
  savedPath: string,
  expectedDocId: string,
  expectedVersion: number
): Promise<'switched' | 'stale' | 'failed'> {
  if (!PROJECT_KEY) return 'failed';
  try {
    const res = await fetch(
      particlesApiBase + 'project/preview?path=' + encodeURIComponent(savedPath)
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '回读新保存粒子失败');
    // Abort auto-switch if the user kept editing or switched particles while the request was in flight.
    if (!doc || currentMeta?.id !== expectedDocId || editVersion !== expectedVersion) {
      void refreshProjectEffectList();
      return 'stale';
    }
    const ok = loadBundle(
      {
        id: savedPath,
        name: savedPath.split('/').pop() || savedPath,
        source: 'project',
        sourcePath: savedPath,
        slug: savedPath.split('/').slice(-2, -1)[0],
        entry: data.entry,
        duration: data.duration,
        files: data.files,
      },
      { force: true }
    );
    if (!ok) return 'failed';
    await refreshProjectEffectList();
    const picker = get<HTMLSelectElement>('efx-starter-select');
    picker.value = `project:${savedPath}`;
    return 'switched';
  } catch {
    void refreshProjectEffectList();
    return 'failed';
  }
}

async function executeSaveAs(): Promise<void> {
  if (!doc || !currentMeta || !PROJECT_KEY || savingEffect) return;
  const stripHidden = get<HTMLInputElement>('efx-strip-hidden').checked;
  const emitters = summarizeEmitters(doc);
  if (stripHidden && emitters.every((e) => !e.enabled)) {
    get('efx-save-status').textContent =
      '当前所有图层都已隐藏，勾除隐藏层后将没有剩余图层，请至少显示 1 层或取消勾选。';
    return;
  }
  const hadStrippedHidden = stripHidden && emitters.some((e) => !e.enabled);
  const finalXml = serializeCascadeDoc(doc, { stripDisabled: stripHidden });
  const files: Array<{ path: string; data: string }> = [];
  for (const [p, raw] of bundleFiles) {
    const bytes = p === currentMeta.entry ? encoder.encode(finalXml) : raw;
    files.push({ path: p, data: bytesToBase64(bytes) });
  }
  const saveDocId = currentMeta.id;
  const saveVersion = editVersion;
  savingEffect = true;
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'maker-effect-editor:saving', saving: true }, window.location.origin);
  }
  updateSaveSlugPreview();
  get('efx-save-status').textContent = '正在写入项目…';
  try {
    const slug = get<HTMLInputElement>('efx-save-slug').value.trim();
    const res = await fetch(`${API_BASE}/save-effect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'save-as',
        slug,
        entry: currentMeta.entry,
        duration: estimateEffectDuration(doc),
        files,
      }),
    });
    const data = (await res.json().catch(() => null)) as { path?: string; count?: number; error?: string } | null;
    if (!res.ok || !data?.path) throw new Error(data?.error || `保存失败 (HTTP ${res.status})`);

    const stillSameAtPost = Boolean(
      doc && currentMeta?.id === saveDocId && editVersion === saveVersion
    );
    let outcome: 'switched' | 'stale' | 'failed' = 'stale';
    if (stillSameAtPost) {
      outcome = await reloadSavedProjectParticle(data.path, saveDocId, saveVersion);
      if (
        outcome === 'failed' &&
        !hadStrippedHidden &&
        doc &&
        currentMeta?.id === saveDocId &&
        editVersion === saveVersion
      ) {
        savedVersion = saveVersion;
        syncDirtyState(true);
        updateHeaderState();
      }
    } else {
      void refreshProjectEffectList();
    }

    const msg =
      outcome === 'switched'
        ? `已另存 ${data.count ?? 0} 个文件到 ${data.path}，并已切换到新粒子（历史记录已重置）`
        : outcome === 'stale'
          ? `已将保存时的副本写入 ${data.path}（你随后继续编辑了当前画布，未强制覆盖）`
          : `已另存 ${data.count ?? 0} 个文件到 ${data.path}（自动回读失败，当前保留原画布，可从下拉框打开新粒子）`;
    const statusBox = get('efx-save-status');
    statusBox.replaceChildren();
    const span = document.createElement('span');
    span.textContent = msg + ' ';
    statusBox.appendChild(span);
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = '复制路径';
    copyBtn.style.marginLeft = '6px';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(data.path!);
        copyBtn.textContent = '已复制';
      } catch {
        copyBtn.textContent = data.path!;
      }
    };
    statusBox.appendChild(copyBtn);
    if (window.parent !== window) {
      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'primary';
      viewBtn.textContent = '查看项目粒子';
      viewBtn.style.marginLeft = '6px';
      viewBtn.onclick = () => {
        saveDialog.close();
        window.parent.postMessage(
          { type: 'maker-effect-editor:view-project', path: data.path },
          window.location.origin
        );
      };
      statusBox.appendChild(viewBtn);
      window.parent.postMessage(
        { type: 'maker-effect-editor:saved', path: data.path, count: data.count ?? 0 },
        window.location.origin
      );
    }
    setStatus(msg);
  } catch (err) {
    get('efx-save-status').textContent = (err as Error).message;
  } finally {
    savingEffect = false;
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'maker-effect-editor:saving', saving: false }, window.location.origin);
    }
    updateSaveSlugPreview();
  }
}
get('efx-do-save-as').onclick = () => void executeSaveAs();

// Merge Layers Modal
const mergeDialog = get<HTMLDialogElement>('efx-merge-dialog');
let mergeSourceBundle: LoadedBundlePayload | null = null;

function renderMergeCandidate(bundle: LoadedBundlePayload): void {
  mergeSourceBundle = bundle;
  const listHost = get('efx-merge-layers');
  listHost.replaceChildren();
  const entryObj = bundle.files.find((f) => f.path === bundle.entry);
  if (!entryObj) return;
  const xml = decoder.decode(base64ToBytes(entryObj.data));
  const parsed = parseCascadeDoc(xml);
  const emitters = summarizeEmitters(parsed);
  get<HTMLInputElement>('efx-merge-prefix').value =
    (bundle.slug || bundle.entry.replace(/\.effect$/i, ''))
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .slice(0, 24) || 'merged';
  emitters.forEach((em) => {
    const lbl = document.createElement('label');
    lbl.className = 'efx-check-row';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = true;
    chk.dataset.mergeIndex = String(em.index);
    lbl.append(chk, document.createTextNode(`${em.name} (${em.kind} · ${em.material.split('/').pop()})`));
    listHost.append(lbl);
  });
  get<HTMLButtonElement>('efx-merge-confirm').disabled = emitters.length === 0;
  get('efx-merge-status').textContent = `来源包含 ${emitters.length} 个图层，勾选后点击合并。`;
}

async function loadMergeSelection(val: string): Promise<void> {
  const seq = ++mergeLoadSeq;
  mergeSourceBundle = null;
  get<HTMLButtonElement>('efx-merge-confirm').disabled = true;
  get('efx-merge-layers').replaceChildren();
  if (!val) {
    get('efx-merge-status').textContent = '';
    return;
  }
  get('efx-merge-status').textContent = '正在加载来源粒子…';
  try {
    if (val.startsWith('project:') && PROJECT_KEY) {
      const p = val.slice(8);
      const res = await fetch(particlesApiBase + 'project/preview?path=' + encodeURIComponent(p));
      const data = await res.json();
      if (seq !== mergeLoadSeq || !mergeDialog.open) return;
      if (!res.ok) throw new Error(data.error || '读取项目粒子失败');
      renderMergeCandidate({
        id: p,
        name: p.split('/').pop() || p,
        source: 'project',
        sourcePath: p,
        entry: data.entry,
        duration: data.duration,
        files: data.files,
      });
    }
  } catch (err) {
    if (seq !== mergeLoadSeq || !mergeDialog.open) return;
    get('efx-merge-status').textContent = (err as Error).message;
  }
}

get('efx-merge-btn').onclick = () => {
  mergeLoadSeq += 1;
  mergeSourceBundle = null;
  const sel = get<HTMLSelectElement>('efx-merge-source');
  sel.replaceChildren(new Option('选择项目粒子…', ''));
  projectEffectPaths.forEach((p) => sel.append(new Option(`项目 · ${p}`, `project:${p}`)));
  get('efx-merge-layers').replaceChildren();
  get<HTMLButtonElement>('efx-merge-confirm').disabled = true;
  get('efx-merge-status').textContent =
    projectEffectPaths.length === 0
      ? '当前项目暂无其他粒子，可点击右侧「从本地 .zip/.effect 读取」，或先从公共粒子库导入。'
      : '';
  mergeDialog.showModal();
  const other = projectEffectPaths.find((p) => p !== currentMeta?.sourcePath);
  if (other) {
    sel.value = `project:${other}`;
    void loadMergeSelection(sel.value);
  }
};
mergeDialog.onclose = () => {
  mergeLoadSeq += 1;
  mergeSourceBundle = null;
};
get('efx-merge-close').onclick = () => {
  mergeLoadSeq += 1;
  mergeDialog.close();
};
get<HTMLSelectElement>('efx-merge-source').onchange = (e) =>
  void loadMergeSelection((e.target as HTMLSelectElement).value);
get('efx-merge-upload').onclick = () => get<HTMLInputElement>('efx-merge-file').click();
get<HTMLInputElement>('efx-merge-file').onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  const seq = ++mergeLoadSeq;
  mergeSourceBundle = null;
  get<HTMLButtonElement>('efx-merge-confirm').disabled = true;
  get('efx-merge-layers').replaceChildren();
  get('efx-merge-status').textContent = `正在读取本地文件 ${f.name}…`;
  try {
    const bundle = await parseLocalFileToBundle(f);
    if (seq !== mergeLoadSeq || !mergeDialog.open) return;
    get<HTMLSelectElement>('efx-merge-source').value = '';
    renderMergeCandidate(bundle);
  } catch (err) {
    if (seq !== mergeLoadSeq || !mergeDialog.open) return;
    get('efx-merge-status').textContent = (err as Error).message;
  }
};
get('efx-merge-confirm').onclick = () => {
  if (!doc || !mergeSourceBundle) return;
  const indices = [...get('efx-merge-layers').querySelectorAll<HTMLInputElement>('input:checked')].map(
    (el) => Number(el.dataset.mergeIndex)
  );
  if (indices.length === 0) {
    get('efx-merge-status').textContent = '请至少勾选 1 个图层';
    return;
  }
  const sourceMap = new Map<string, Uint8Array>();
  for (const f of mergeSourceBundle.files) sourceMap.set(f.path, base64ToBytes(f.data));
  const sourceXml = decoder.decode(sourceMap.get(mergeSourceBundle.entry)!);
  const prefix = get<HTMLInputElement>('efx-merge-prefix').value.trim() || 'merged';
  pushUndo();
  const out = mergeEmittersFromBundle({
    targetDoc: doc,
    targetFiles: bundleFiles,
    sourceXml,
    sourceFiles: sourceMap,
    sourceEntryPath: mergeSourceBundle.entry,
    emitterIndices: indices,
    prefix,
  });
  renderAll();
  scheduleHotReload();
  mergeDialog.close();
  setStatus(`已合并 ${out.addedCount} 个图层（复制 ${out.copiedFiles.length} 个依赖文件）`);
};

function renderProjectPicker(): void {
  const picker = get<HTMLSelectElement>('efx-starter-select');
  const prevVal = picker.value;
  picker.replaceChildren(
    new Option(projectEffectPaths.length > 0 ? '切换项目粒子…' : '暂无项目粒子', '')
  );
  for (const p of projectEffectPaths) {
    picker.append(new Option(`项目 · ${p.split('/').pop()}`, `project:${p}`));
  }
  if (prevVal && [...picker.options].some((o) => o.value === prevVal)) {
    picker.value = prevVal;
  }
}

async function refreshProjectEffectList(): Promise<void> {
  if (!PROJECT_KEY) {
    projectEffectPaths = [];
    renderProjectPicker();
    return;
  }
  try {
    const pRes = await fetch(particlesApiBase + 'project/list');
    const pData = (await pRes.json()) as { effects?: string[] };
    projectEffectPaths = pData.effects || [];
  } catch {
    projectEffectPaths = [];
  }
  renderProjectPicker();
}

function showEmptyState(): void {
  const veil = get('efx-veil');
  veil.hidden = false;
  veil.replaceChildren();
  const msg = document.createElement('span');
  msg.textContent = '请选择要编辑的官方或项目粒子，或直接打开本地 .effect / .zip 文件';
  veil.append(msg);
  const row = document.createElement('div');
  row.className = 'efx-inline-row';
  if (window.parent !== window) {
    const libBtn = document.createElement('button');
    libBtn.className = 'primary';
    libBtn.textContent = '去公共粒子库挑选';
    libBtn.onclick = () => {
      window.parent.postMessage(
        { type: 'maker-effect-editor:switch-tab', tab: 'library' },
        window.location.origin
      );
    };
    row.append(libBtn);
  }
  const localBtn = document.createElement('button');
  localBtn.textContent = '打开本地 .effect / .zip';
  localBtn.onclick = () => get<HTMLInputElement>('efx-file-input').click();
  row.append(localBtn);
  veil.append(row);
  updateHeaderState();
  setStatus('尚未加载粒子');
}

// Quick switcher & initial boot
async function init(): Promise<void> {
  if (window.parent !== window) {
    const goLib = get('efx-go-library');
    goLib.hidden = false;
    goLib.onclick = () => {
      window.parent.postMessage(
        { type: 'maker-effect-editor:switch-tab', tab: 'library' },
        window.location.origin
      );
    };
  }
  document.addEventListener('click', (e) => {
    const menu = document.getElementById('efx-more-menu') as HTMLDetailsElement | null;
    if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
  });

  await refreshProjectEffectList();

  const picker = get<HTMLSelectElement>('efx-starter-select');
  picker.onchange = async () => {
    const v = picker.value;
    if (!v) return;
    const prevValue = currentMeta?.source === 'project' && currentMeta.sourcePath ? `project:${currentMeta.sourcePath}` : '';
    if (v === prevValue) return;
    if (dirty && !window.confirm('当前粒子有未保存修改，切换将放弃这些修改，确定继续？')) {
      picker.value = prevValue;
      return;
    }
    const seq = ++pickerLoadSeq;
    const startGen = docGeneration;
    const startVersion = editVersion;
    if (v.startsWith('project:') && PROJECT_KEY) {
      const p = v.slice(8);
      setStatus(`正在读取项目粒子 ${p}…`);
      try {
        const res = await fetch(particlesApiBase + 'project/preview?path=' + encodeURIComponent(p));
        const data = await res.json();
        // Discard stale response if a newer picker load started OR user switched to another particle (local/library/save).
        if (seq !== pickerLoadSeq || docGeneration !== startGen) return;
        if (!res.ok) throw new Error(data.error || '读取失败');
        if (
          editVersion !== startVersion &&
          dirty &&
          !window.confirm('读取期间当前粒子又有新修改，确认放弃并切换到新粒子？')
        ) {
          picker.value = prevValue;
          return;
        }
        const ok = loadBundle(
          {
            id: p,
            name: p.split('/').pop() || p,
            source: 'project',
            sourcePath: p,
            slug: p.split('/').slice(-2, -1)[0],
            entry: data.entry,
            duration: data.duration,
            files: data.files,
          },
          { force: true }
        );
        if (!ok) picker.value = prevValue;
      } catch (err) {
        if (seq !== pickerLoadSeq || docGeneration !== startGen) return;
        picker.value = prevValue;
        setStatus('读取项目粒子失败：' + (err as Error).message);
      }
    }
  };

  // Notify parent we're ready to receive a bundle from 公共粒子库 / 项目粒子
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'maker-effect-editor:ready' }, window.location.origin);
  }

  // If parent doesn't push a bundle within 150ms, load first project particle or show empty state
  window.setTimeout(() => {
    if (doc) return;
    if (projectEffectPaths.length > 0) {
      picker.value = `project:${projectEffectPaths[0]}`;
      void picker.onchange?.(new Event('change'));
    } else {
      showEmptyState();
    }
  }, 150);
}

void init();
