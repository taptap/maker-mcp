import type { CanvasNode } from '../contracts.js';
import { isCanvasNodeStale } from '../core/dependencies.js';
export function createAnimationCards(
  mediaUrl: (path: string) => string,
  onRefresh?: (animationId: string) => void
) {
  type Reused = {
    key: string;
    canvas: HTMLCanvasElement;
    atlas: HTMLImageElement;
    atlases: Map<string, HTMLImageElement>;
    ready: boolean;
    failed: boolean;
    current: number;
    started: number;
    label?: HTMLElement;
    play?: HTMLButtonElement;
    card?: HTMLElement;
    version: number;
    visible: boolean;
  };
  const playing = new Set<string>();
  const mounted = new Map<
    string,
    {
      draw: (index: number) => void;
      fps: number;
      count: number;
      started: number;
      previewTick: number;
      /** Cumulative end times (ms) when frames carry their own duration. */
      ends?: number[];
    }
  >();
  // Kept inside the factory (not a page global) so the helper still works when injected via toString().
  const reused = new Map<string, Reused>();
  type InteractiveEntry = {
    id: string;
    key: string;
    src: string;
    apiBase: string;
    title: string;
    stage: HTMLElement;
    poster: HTMLCanvasElement;
    frame: HTMLIFrameElement | null;
    cleanupFrame: (() => void) | null;
    failed: boolean;
    visible: boolean;
    lastActive: number;
    lastReloadAt: number;
  };
  // Cap simultaneous active WebGL2 iframes safely below Chromium/Safari's 16-context hard limit.
  const MAX_ACTIVE_INTERACTIVE = 10;
  // Renew short-lived foil preview session tokens before their 30-minute server TTL expires.
  const FOIL_SESSION_KEEPALIVE_MS = 10 * 60 * 1000;
  const FOIL_SESSION_RELOAD_COOLDOWN_MS = 15 * 1000;
  let interactiveClock = 0;
  let keepaliveTimer: number | null = null;
  let lastKeepaliveAt = 0;
  const interactiveFrames = new Map<string, InteractiveEntry>();
  const interactiveObserved = new Map<Element, string>();
  const observed = new Map<Element, string>();
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const id = observed.get(entry.target);
            const item = id && reused.get(id);
            if (item) item.visible = entry.isIntersecting;
          }
          schedule();
        });
  function syncKeepaliveTimer() {
    if (typeof window === 'undefined' || typeof window.setInterval !== 'function') return;
    let hasMounted = false;
    for (const entry of interactiveFrames.values()) {
      if (entry.frame && entry.apiBase) {
        hasMounted = true;
        break;
      }
    }
    if (hasMounted && keepaliveTimer === null) {
      lastKeepaliveAt = Date.now();
      keepaliveTimer = window.setInterval(keepaliveFoilSessions, FOIL_SESSION_KEEPALIVE_MS);
    } else if (!hasMounted && keepaliveTimer !== null) {
      window.clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
  }
  function reloadInteractiveEntry(entry: InteractiveEntry) {
    const now = Date.now();
    if (now - entry.lastReloadAt < FOIL_SESSION_RELOAD_COOLDOWN_MS) return;
    entry.lastReloadAt = now;
    releaseInteractiveFrame(entry);
    entry.failed = false;
    if (!paused && !document.hidden && entry.visible && entry.stage.isConnected) {
      mountInteractiveFrame(entry);
    }
  }
  function keepaliveFoilSessions() {
    if (paused || document.hidden || typeof fetch !== 'function') return;
    const bases = new Set<string>();
    for (const entry of interactiveFrames.values()) {
      if (entry.frame && entry.apiBase) bases.add(entry.apiBase);
    }
    if (!bases.size) {
      syncKeepaliveTimer();
      return;
    }
    lastKeepaliveAt = Date.now();
    for (const apiBase of bases) {
      void fetch(apiBase + '/canvas-foil-preview/keepalive', {
        method: 'POST',
        credentials: 'same-origin',
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && typeof data === 'object' && data.renewed === 0) {
            for (const entry of interactiveFrames.values()) {
              if (entry.frame && entry.apiBase === apiBase) {
                reloadInteractiveEntry(entry);
              }
            }
          }
        })
        .catch(() => {
          // Non-fatal: keep mounted preview and retry on next heartbeat or focus.
        });
    }
  }
  function releaseInteractiveFrame(entry: InteractiveEntry) {
    if (entry.cleanupFrame) {
      entry.cleanupFrame();
      entry.cleanupFrame = null;
    }
    if (!entry.frame) {
      syncKeepaliveTimer();
      return;
    }
    try {
      entry.frame.src = 'about:blank';
    } catch {
      // Ignore detached frame cleanup errors.
    }
    entry.frame.remove();
    entry.frame = null;
    syncKeepaliveTimer();
  }
  function mountInteractiveFrame(entry: InteractiveEntry) {
    if (entry.frame || entry.failed) return;
    const frame = document.createElement('iframe');
    frame.className = 'animation-preview-frame';
    frame.title = (entry.title || '3D 炫卡') + ' · 3D 交互预览';
    // Opaque-origin sandbox: blocks access to parent canvas DOM and console APIs.
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.opacity = '0';
    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
    const failToPoster = () => {
      if (settled || entry.frame !== frame) return;
      settled = true;
      entry.failed = true;
      releaseInteractiveFrame(entry);
    };
    const onMessage = (event: MessageEvent) => {
      if (entry.frame !== frame || event.source !== frame.contentWindow) return;
      const type = event.data && typeof event.data === 'object' ? event.data.type : '';
      if (type === 'maker-foil-preview-session-expired') {
        reloadInteractiveEntry(entry);
        return;
      }
      if (settled) return;
      if (type === 'maker-foil-preview-ready') {
        settled = true;
        window.clearTimeout(timer);
        frame.style.opacity = '1';
      } else if (type === 'maker-foil-preview-error') {
        failToPoster();
      }
    };
    window.addEventListener('message', onMessage);
    const timer = window.setTimeout(failToPoster, 5000);
    entry.cleanupFrame = cleanup;
    frame.addEventListener('error', failToPoster, { once: true });
    frame.src = entry.src;
    entry.frame = frame;
    entry.stage.append(frame);
    syncKeepaliveTimer();
  }
  function syncInteractivePool() {
    if (paused || document.hidden) {
      for (const entry of interactiveFrames.values()) releaseInteractiveFrame(entry);
      return;
    }
    const visibleEntries: InteractiveEntry[] = [];
    for (const entry of interactiveFrames.values()) {
      if (!entry.visible || !entry.stage.isConnected) {
        releaseInteractiveFrame(entry);
      } else {
        visibleEntries.push(entry);
      }
    }
    visibleEntries.sort((a, b) => b.lastActive - a.lastActive);
    const keepIds = new Set(
      visibleEntries.slice(0, MAX_ACTIVE_INTERACTIVE).map((entry) => entry.id)
    );
    for (const entry of visibleEntries) {
      if (!keepIds.has(entry.id)) releaseInteractiveFrame(entry);
    }
    for (const entry of visibleEntries) {
      if (keepIds.has(entry.id)) mountInteractiveFrame(entry);
    }
  }
  let interactiveObserver: IntersectionObserver | undefined;
  function getInteractiveObserver(): IntersectionObserver | undefined {
    if (interactiveObserver || typeof IntersectionObserver === 'undefined') {
      return interactiveObserver;
    }
    interactiveObserver = new IntersectionObserver(
      (entries) => {
        for (const item of entries) {
          const id = interactiveObserved.get(item.target);
          const entry = id && interactiveFrames.get(id);
          if (!entry) continue;
          entry.visible = item.isIntersecting;
          if (item.isIntersecting) entry.lastActive = ++interactiveClock;
        }
        syncInteractivePool();
      },
      { rootMargin: '200px' }
    );
    return interactiveObserver;
  }
  let request = 0;
  let generation = 0;
  // Host panel closed: stop the frame loop entirely (document.hidden stays false in an iframe the
  // host only hides with CSS).
  let paused = false;
  function active() {
    return [...playing].some((id) => reused.get(id)?.visible && (mounted.get(id)?.count || 0) > 1);
  }
  function schedule() {
    if (paused || document.hidden || !active()) {
      cancelAnimationFrame(request);
      request = 0;
    } else if (!request) request = requestAnimationFrame(tick);
  }
  document.addEventListener('visibilitychange', () => {
    schedule();
    syncInteractivePool();
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', () => {
      if (paused || document.hidden) return;
      if (Date.now() - lastKeepaliveAt >= FOIL_SESSION_KEEPALIVE_MS) {
        keepaliveFoilSessions();
      }
    });
  }
  function tick(now: number) {
    request = 0;
    if (paused) return;
    if (!document.hidden) {
      for (const id of playing) {
        const item = mounted.get(id);
        if (!item || !reused.get(id)?.visible || item.count < 2) continue;
        const elapsed = Math.max(0, now - item.started);
        // Card previews draw at most 12 times per second without slowing the source timeline.
        const previewTick = Math.floor((elapsed * 12) / 1000);
        if (item.previewTick === previewTick) continue;
        item.previewTick = previewTick;
        if (item.ends) {
          const at = elapsed % item.ends[item.ends.length - 1];
          let index = 0;
          while (index < item.ends.length - 1 && at >= item.ends[index]) index += 1;
          item.draw(index);
        } else item.draw(Math.floor((elapsed * item.fps) / 1000) % item.count);
      }
    }
    schedule();
  }
  return {
    setPaused(value: boolean) {
      paused = value;
      schedule();
      syncInteractivePool();
    },
    beginRender(nodes: CanvasNode[]) {
      generation += 1;
      cancelAnimationFrame(request);
      request = 0;
      observer?.disconnect();
      observed.clear();
      mounted.clear();
      for (const id of playing)
        if (!nodes.some((node) => node.id === id && node.type === 'animation')) playing.delete(id);
      for (const id of [...reused.keys()])
        if (!nodes.some((node) => node.id === id && node.type === 'animation')) reused.delete(id);
      for (const id of [...interactiveFrames.keys()]) {
        if (!nodes.some((node) => node.id === id && node.type === 'animation')) {
          const dead = interactiveFrames.get(id)!;
          interactiveObserver?.unobserve(dead.stage);
          interactiveObserved.delete(dead.stage);
          releaseInteractiveFrame(dead);
          interactiveFrames.delete(id);
        }
      }
    },
    render(card: HTMLElement, node: CanvasNode, source?: CanvasNode) {
      const info = node.frameSetInfo;
      if (!info || !node.assetPath || !info.frames.length) return;
      const url = mediaUrl(node.assetPath);
      const foilMatch =
        typeof info.interactivePreviewPath === 'string'
          ? /^assets\/FoilCard\/([A-Za-z0-9_-]{1,80})\/web\/(index|entrance|gallery_ui|awakening|flying_cards_fx)\.html(?:\?([A-Za-z0-9_=&%-]{1,120}))?$/.exec(
              info.interactivePreviewPath
            )
          : null;
      // TODO(web): 若 Web 端接入交互式炫卡预览，需通过 CanvasDocumentStore 注入预览 URL 替代本地 canvas-foil-preview 路由。
      const apiMatch = foilMatch
        ? /^(.*\/api\/projects\/[^/]+)\/canvas-media(?:\?|$)/.exec(url)
        : null;
      if (foilMatch && apiMatch) {
        card.dataset.interactiveCardKey =
          (info.interactivePreviewPath || '') +
          '|' +
          (node.assetPath || '') +
          '|' +
          (node.assetVersion || '') +
          '|' +
          url;
        const extraQuery = foilMatch[3] ? '&' + foilMatch[3] : '';
        const embedKey =
          apiMatch[1] + '|' + foilMatch[1] + '|' + foilMatch[2] + '|' + extraQuery + '|' + url;
        const iframeSrc =
          apiMatch[1] +
          '/canvas-foil-preview/' +
          foilMatch[1] +
          '/web/' +
          foilMatch[2] +
          '.html?embed=1&chrome=0' +
          extraQuery +
          '&v=' +
          encodeURIComponent(url);
        let cached = interactiveFrames.get(node.id);
        if (!cached || cached.key !== embedKey) {
          if (cached) {
            interactiveObserver?.unobserve(cached.stage);
            interactiveObserved.delete(cached.stage);
            releaseInteractiveFrame(cached);
          }
          const stage = document.createElement('div');
          stage.className = 'animation-preview-stage';
          const poster = document.createElement('canvas');
          poster.className = 'animation-preview-poster';
          const f0 = info.frames[0];
          const fw = Math.max(1, f0.sourceWidth || f0.width);
          const fh = Math.max(1, f0.sourceHeight || f0.height);
          const ratio = Math.min(1, 512 / Math.max(fw, fh));
          poster.width = Math.max(1, Math.round(fw * ratio));
          poster.height = Math.max(1, Math.round(fh * ratio));
          const posterImg = new Image();
          posterImg.onload = () => {
            const ctx = poster.getContext('2d');
            if (!ctx) return;
            ctx.clearRect(0, 0, poster.width, poster.height);
            ctx.drawImage(
              posterImg,
              f0.x,
              f0.y,
              f0.width,
              f0.height,
              0,
              0,
              poster.width,
              poster.height
            );
          };
          posterImg.src = f0.atlasPath ? mediaUrl(f0.atlasPath) : url;
          stage.append(poster);
          const io = getInteractiveObserver();
          const nextEntry: InteractiveEntry = {
            id: node.id,
            key: embedKey,
            src: iframeSrc,
            apiBase: apiMatch[1],
            title: node.title || '3D 炫卡',
            stage,
            poster,
            frame: null,
            cleanupFrame: null,
            failed: false,
            visible: !io,
            lastActive: ++interactiveClock,
            lastReloadAt: 0,
          };
          const promote = () => {
            nextEntry.visible = true;
            nextEntry.lastActive = ++interactiveClock;
            syncInteractivePool();
          };
          stage.addEventListener('pointerenter', promote);
          stage.addEventListener('pointerdown', (event) => {
            event.stopPropagation();
            promote();
          });
          stage.addEventListener('mousedown', (event) => event.stopPropagation());
          cached = nextEntry;
          interactiveFrames.set(node.id, cached);
          if (io) {
            interactiveObserved.set(stage, node.id);
            io.observe(stage);
          }
        }
        card.classList?.add?.('animation-autoplay', 'animation-interactive');
        card.append(cached.stage);
        if (!getInteractiveObserver()) syncInteractivePool();
        return;
      }
      const key = [
        url,
        (info.atlasPaths || []).map(mediaUrl).join(','),
        info.fps,
        info.frames
          .map((frame) =>
            [
              frame.x,
              frame.y,
              frame.width,
              frame.height,
              frame.sourceWidth,
              frame.sourceHeight,
              frame.offsetX,
              frame.offsetY,
              frame.duration,
            ].join(',')
          )
          .join(';'),
      ].join('|');
      const autoPlay = info.autoPlay === true;
      let entry = reused.get(node.id);
      // Normal cards start paused; autoPlay cards start playing automatically while visible.
      if (!entry || entry.key !== key || entry.failed) {
        const canvas = document.createElement('canvas');
        canvas.className = 'animation-preview checkerboard';
        if (autoPlay && info.frames[0]) {
          const fw = info.frames[0].sourceWidth || info.frames[0].width;
          const fh = info.frames[0].sourceHeight || info.frames[0].height;
          const ratio = Math.min(1, 480 / Math.max(1, fw, fh));
          canvas.width = Math.max(1, Math.round(fw * ratio));
          canvas.height = Math.max(1, Math.round(fh * ratio));
        } else {
          canvas.width = 320;
          canvas.height = 240;
        }
        entry = {
          key,
          canvas,
          atlas: new Image(),
          atlases: new Map(),
          ready: false,
          failed: false,
          current: -1,
          started: performance.now(),
          version: generation,
          visible: !observer,
        };
        reused.set(node.id, entry);
        if (autoPlay && info.frames.length > 1) playing.add(node.id);
      }
      const item = entry;
      item.version = generation;
      item.card = card;
      if (observer) {
        observed.set(card, node.id);
        observer.observe(card);
      }
      const canvas = item.canvas;
      const isHdAutoPlay = autoPlay && Math.max(canvas.width, canvas.height) > 256;
      if (autoPlay) {
        card.classList?.add?.('animation-autoplay');
        card.classList?.toggle?.('animation-hd-autoplay', isHdAutoPlay);
        canvas.classList?.add?.('animation-preview-fill');
        canvas.classList?.toggle?.('animation-preview-hd', isHdAutoPlay);
      } else {
        card.classList?.remove?.('animation-autoplay', 'animation-hd-autoplay');
        canvas.classList?.remove?.('animation-preview-fill', 'animation-preview-hd');
      }
      const label = document.createElement('span');
      label.className = 'animation-caption';
      const controls = document.createElement('div');
      controls.className = autoPlay
        ? 'animation-controls animation-controls-overlay'
        : 'animation-controls';
      const play = document.createElement('button');
      play.type = 'button';
      play.textContent = playing.has(node.id) ? '暂停' : '播放';
      play.disabled = true;
      item.label = label;
      item.play = autoPlay ? undefined : play;
      if (autoPlay) controls.append(label);
      else controls.append(play, label);
      card.append(canvas, controls);
      if (source && isCanvasNodeStale(node, source)) {
        const stale = document.createElement('small');
        stale.className = 'generation-status generation-status-stale';
        stale.textContent = '序列帧已变化，动画仍保留当前版本';
        const refresh = document.createElement('button');
        refresh.type = 'button';
        refresh.textContent = '刷新动画';
        refresh.className = 'generation-action generation-action-primary';
        refresh.addEventListener('click', (event) => {
          event.stopPropagation();
          onRefresh?.(node.id);
        });
        controls.append(stale, refresh);
      }
      const caption = (index: number) => {
        if (item.label)
          item.label.textContent =
            index +
            1 +
            ' / ' +
            info.frames.length +
            ' · ' +
            info.fps +
            ' FPS' +
            (info.pages && info.pages > 1 ? ' · 共 ' + info.pages + ' 张图集' : '');
      };
      const draw = (index: number) => {
        if (item.current === index) return;
        item.current = index;
        const frame = info.frames[index];
        const context = canvas.getContext('2d')!;
        // Trimmed frames sit at their offset inside the untrimmed source box, so the sprite keeps
        // its place across frames instead of each crop being centred on its own.
        const boxWidth = frame.sourceWidth || frame.width;
        const boxHeight = frame.sourceHeight || frame.height;
        const scale = Math.min(canvas.width / boxWidth, canvas.height / boxHeight);
        if (autoPlay && boxWidth <= 160 && boxHeight <= 160) context.imageSmoothingEnabled = false;
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(
          frame.atlasPath ? item.atlases.get(frame.atlasPath)! : item.atlas,
          frame.x,
          frame.y,
          frame.width,
          frame.height,
          (canvas.width - boxWidth * scale) / 2 + (frame.offsetX || 0) * scale,
          (canvas.height - boxHeight * scale) / 2 + (frame.offsetY || 0) * scale,
          frame.width * scale,
          frame.height * scale
        );
        caption(index);
        canvas.dataset.frameIndex = String(index);
      };
      const mount = () => {
        if (item.play) item.play.disabled = info.frames.length < 2;
        // Opening or reopening starts on frame 0 while paused. A later render keeps item.current.
        if (item.current < 0) draw(0);
        else caption(item.current);
        let total = 0;
        const ends = info.frames.some((frame) => frame.duration)
          ? info.frames.map((frame) => (total += frame.duration || 1000 / info.fps))
          : undefined;
        const timing = {
          draw,
          fps: info.fps,
          count: info.frames.length,
          started: item.started,
          previewTick: -1,
          ends,
        };
        mounted.set(node.id, timing);
        schedule();
      };
      if (info.missingPages?.length) {
        label.textContent = '图集缺失，无法完整播放';
        play.disabled = true;
        return;
      }
      if (info.atlasPaths?.length && !item.ready && !item.failed && !item.atlases.size) {
        let remaining = info.atlasPaths.length;
        for (const path of info.atlasPaths) {
          const image = new Image();
          item.atlases.set(path, image);
          image.onload = () => {
            if (--remaining === 0 && !item.failed) {
              item.ready = true;
              if (item.version === generation && item.card?.isConnected) mount();
            }
          };
          image.onerror = () => {
            item.failed = true;
            if (item.label) item.label.textContent = '图集读取失败，无法完整播放';
          };
          image.src = mediaUrl(path);
        }
      }
      if (item.ready) mount();
      else if (item.failed) label.textContent = '图集读取失败，请检查素材。';
      else if (!info.atlasPaths?.length && !item.atlas.onload) {
        item.atlas.onload = () => {
          item.ready = true;
          if (item.version !== generation || !item.card?.isConnected) return;
          mount();
        };
        item.atlas.onerror = () => {
          item.failed = true;
          if (item.version === generation && item.label)
            item.label.textContent = '图集读取失败，请检查素材。';
        };
        item.atlas.src = url;
      }
      play.addEventListener('click', (event) => {
        event.stopPropagation();
        if (playing.has(node.id)) {
          playing.delete(node.id);
          play.textContent = '播放';
        } else {
          playing.add(node.id);
          play.textContent = '暂停';
          item.started = performance.now();
          const timing = mounted.get(node.id);
          if (timing) {
            timing.started = item.started;
            timing.previewTick = -1;
          }
        }
        schedule();
      });
    },
  };
}
