import { sanitizeDiagnosticValue } from '../server/diagnosticRedaction.js';
import type http from 'node:http';
import { getConfiguredMakerPatUrl, getManualMakerPat, requestMakerPat } from '../auth/pat.js';
import { getManualMakerJwt } from '../auth/jwt.js';
import { loadPat, loadJwt } from '../storage.js';
import { getMakerApiBaseUrl, getMakerEnvironment } from '../config.js';
import {
  checkParticleSlug,
  importParticle,
  listProjectParticles,
  projectParticleBundle,
  unpackParticle,
  type ParticleBundle,
} from './particleFiles.js';
import { ConsoleError } from './types.js';

const MB = 1024 * 1024;
const particleId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

async function download(
  response: http.ServerResponse,
  url: string,
  limit: number,
  token?: string,
  fromEnv = false
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timeout = setTimeout(cancel, limit > 4 * MB ? 30000 : 12000);
  response.once('close', cancel);
  try {
    if (response.destroyed) cancel();
    const res = await fetch(url, {
      redirect: 'error',
      signal: controller.signal,
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      const authFailed = [401, 403].includes(res.status);
      const message =
        token && res.status === 401
          ? fromEnv
            ? 'Maker 登录凭证已过期或无效（来自环境变量 MAKER_PAT / PAT / MAKER_JWT）。请更新或移除对应环境变量并重启制造工作台后重试。'
            : 'Maker 登录状态已过期或凭证无效。请运行 taptap-maker login 重新登录后点击重试。'
          : res.status === 403
            ? '当前 Maker 账号暂无粒子库访问权限，请确认账号权限或切换账号后重试。'
            : 'Maker 粒子资源请求失败（HTTP ' + res.status + '）。';
      throw new ConsoleError(
        message,
        res.status || 502,
        authFailed ? 'MAKER_AUTH_REJECTED' : undefined
      );
    }
    let size = 0;
    const chunks: Uint8Array[] = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.length;
      if (size > limit) {
        await reader.cancel();
        throw new ConsoleError('粒子资源体积超限。', 413);
      }
      chunks.push(chunk);
    }
    return { bytes: Buffer.concat(chunks), headers: res.headers };
  } catch (error) {
    if (error instanceof ConsoleError) throw error;
    throw new ConsoleError('加载 Maker 粒子资源失败，请检查网络后重试。', 502);
  } finally {
    clearTimeout(timeout);
    response.off('close', cancel);
  }
}

// The official v1 shell has no version manifest. Check compatibility separately from
// isolation: the document always runs as an opaque sandbox with a limited network policy.
function adaptViewer(raw: string, origin: string) {
  const protocol = raw.match(
    /<meta\b[^>]*\bname\s*=\s*["']?maker-particle-viewer-protocol\b[^>]*>/i
  )?.[0];
  if (protocol && !/\bcontent\s*=\s*(?:"1"|'1'|1(?=\s|\/?>))/i.test(protocol))
    throw new ConsoleError('Web 粒子播放器协议已升级，请更新制造工作台。', 502);
  const html = raw.replace(
    /\bhostOrigin\s*\+\s*(["'])\/api\/v1\/particles\/live-host\/\1/g,
    JSON.stringify(origin + '/api/v1/particles/live-host/')
  );
  if (
    html === raw ||
    ![
      'engineReady',
      'loadBundle',
      'warmupReady',
      'startPlayback',
      'liveControl',
      'liveState',
    ].every((marker) => raw.includes(marker))
  )
    throw new ConsoleError('Web 粒子播放器内容异常或协议不兼容，请重试或更新制造工作台。', 502);
  return html;
}

async function serveParticleViewer(
  response: http.ServerResponse,
  resolveRoot?: () => string | undefined
) {
  let html: string;
  let connections = "'none'";
  try {
    const env = getMakerEnvironment(undefined, resolveRoot?.());
    // Executable documents must never follow a configurable API or web URL override.
    const origin = env === 'rnd' ? 'https://fuping.agnt.xd.com' : 'https://maker.taptap.cn';
    const { bytes, headers } = await download(
      response,
      origin + '/particle-viewer/live-embed.html',
      MB
    );
    if (!/^text\/html(?:;|$)/i.test(headers.get('content-type') || ''))
      throw new ConsoleError('粒子播放器页面格式异常。', 502);
    html = adaptViewer(bytes.toString(), origin);
    connections =
      'blob: https://tapcode-sce.spark.xd.com ' + origin + '/api/v1/particles/live-host/';
  } catch (error) {
    if (response.destroyed) return;
    const message =
      error instanceof ConsoleError ? error.message : '无法加载粒子播放器，请检查项目状态。';
    const payload = JSON.stringify({
      type: 'liveError',
      error: sanitizeDiagnosticValue(message),
    }).replace(/</g, '\\u003c');
    html =
      '<!doctype html><script>parent.postMessage(' +
      payload +
      ',new URL(location.href).origin)</script>';
  }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cross-Origin-Embedder-Policy': 'credentialless',
    'Content-Security-Policy': [
      'sandbox allow-scripts',
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
      "script-src 'unsafe-inline' 'unsafe-eval' blob:",
      'worker-src blob:',
      "style-src 'unsafe-inline'",
      'img-src data: blob:',
      'connect-src ' + connections,
    ].join('; '),
  });
  response.end(html);
}

function preview(bundle: ParticleBundle) {
  return {
    entry: bundle.entry,
    duration: bundle.duration,
    files: Array.from(bundle.files, ([path, data]) => ({ path, data: data.toString('base64') })),
  };
}

export async function handleParticles(input: {
  method: string;
  suffix: string;
  params: URLSearchParams;
  resolveRoot?: () => string | undefined;
  response: http.ServerResponse;
  readBody: () => Promise<Record<string, unknown>>;
  json: (status: number, value: unknown) => void;
}) {
  const { method, suffix, params, resolveRoot, response, readBody, json } = input;
  if (method === 'GET' && suffix === 'particles/viewer')
    return serveParticleViewer(response, resolveRoot);
  const root = resolveRoot?.();
  if (method === 'GET' && suffix === 'particles/project/list') {
    if (!root) throw new ConsoleError('请先选择本地项目。', 400);
    return json(200, listProjectParticles(root));
  }
  if (method === 'GET' && suffix === 'particles/project/preview') {
    if (!root) throw new ConsoleError('请先选择本地项目。', 400);
    return json(200, preview(projectParticleBundle(root, params.get('path') || '')));
  }
  const importing = method === 'POST' && suffix === 'particles/import';
  if (importing && !root) throw new ConsoleError('请先选择本地项目后再导入粒子。', 400);
  if (
    !importing &&
    (method !== 'GET' ||
      !['particles/list', 'particles/preview', 'particles/thumbnail'].includes(suffix))
  )
    throw new ConsoleError('Not found.', 404);
  const manualPat = getManualMakerPat();
  const diskPat = manualPat ? null : loadPat();
  const manualJwt = manualPat || diskPat ? null : getManualMakerJwt();
  const diskJwt = manualPat || diskPat || manualJwt ? null : loadJwt();
  let token = (manualPat || diskPat)?.token?.trim();
  const fromEnv = Boolean(manualPat || manualJwt);
  if (!token) {
    const jwt = manualJwt || diskJwt;
    if (jwt?.token?.trim()) {
      if (getConfiguredMakerPatUrl()) {
        try {
          token = (await requestMakerPat({ jwt: jwt.token.trim() }))?.token?.trim();
        } catch {
          // Fall back to JWT directly if silent PAT creation fails.
        }
      }
      if (!token) token = jwt.token.trim();
    }
  }
  if (!token) {
    throw new ConsoleError(
      '未检测到 Maker 登录状态。请先运行 taptap-maker login（或在插件设置中配置 PAT）后再点击重试。',
      401,
      'MAKER_AUTH_REQUIRED'
    );
  }
  const base = getMakerApiBaseUrl(getMakerEnvironment(undefined, root)) + '/particles';
  if (suffix === 'particles/list') {
    const query = new URLSearchParams({
      pageSize: '48',
      includeCounts: 'false',
      sort: params.get('q') ? 'relevance' : 'newest',
    });
    for (const field of ['q', 'category', 'cadence', 'track', 'theme', 'page']) {
      const value = params.get(field)?.trim();
      if (value) query.set(field, value.slice(0, 100));
    }
    const { bytes } = await download(response, base + '?' + query, MB, token, fromEnv);
    const invalid = new ConsoleError('粒子列表格式异常，请稍后重试。', 502);
    let data;
    try {
      data = JSON.parse(bytes.toString());
    } catch {
      throw invalid;
    }
    const { particles, pagination } = data || {};
    if (
      !Array.isArray(particles) ||
      !Number.isSafeInteger(pagination?.total) ||
      pagination.total < 0 ||
      typeof pagination.hasMore !== 'boolean' ||
      !particles.every(
        (p) =>
          p &&
          typeof p.id === 'string' &&
          particleId.test(p.id) &&
          typeof p.name === 'string' &&
          typeof p.slug === 'string' &&
          typeof p.entryPath === 'string' &&
          typeof p.category === 'string' &&
          typeof p.hasThumbnail === 'boolean' &&
          Array.isArray(p.tags) &&
          p.tags.every((t: unknown) => typeof t === 'string')
      )
    )
      throw invalid;
    return json(200, {
      particles: particles.map(
        ({ id, name, slug, category, tags, hasThumbnail, entryPath }: Record<string, unknown>) => ({
          id,
          name,
          slug,
          category,
          tags,
          hasThumbnail,
          entryPath,
        })
      ),
      pagination,
    });
  }
  const body = importing ? await readBody() : undefined;
  const id = body ? body.id : params.get('id');
  if (typeof id !== 'string' || !particleId.test(id)) throw new ConsoleError('粒子 ID 无效。');
  const url = base + '/' + id;
  if (suffix === 'particles/thumbnail') {
    const { bytes, headers } = await download(response, url + '/thumbnail', 4 * MB, token, fromEnv);
    const mime = (headers.get('content-type') || 'image/webp').split(';')[0].trim().toLowerCase();
    if (!['image/webp', 'image/png', 'image/jpeg'].includes(mime))
      throw new ConsoleError('粒子缩略图格式异常。', 502);
    response.writeHead(200, { 'Content-Type': mime });
    response.end(bytes);
    return;
  }
  if (body) checkParticleSlug(body.slug);
  const { bytes, headers } = await download(response, url + '/bundle', 64 * MB, token, fromEnv);
  let bundle: ParticleBundle;
  try {
    const entry = decodeURIComponent(headers.get('X-Particle-Entry') || '');
    if (!entry) throw new ConsoleError('粒子包缺少入口文件。', 502);
    bundle = await unpackParticle(bytes, entry, Number(headers.get('X-Particle-Duration')) || 0);
  } catch (error) {
    throw new ConsoleError(
      error instanceof ConsoleError ? error.message : '粒子包或入口信息格式异常，请稍后重试。',
      502
    );
  }
  if (!body) return json(200, preview(bundle));
  if (!root || resolveRoot?.() !== root) throw new ConsoleError('项目已切换，请重新选择。', 409);
  return json(200, importParticle(root, body.slug as string, bundle));
}
