import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { ConsoleError } from '../console/types.js';
import { particleEditorMime, readParticleEditorAsset } from './assets.js';
import {
  deleteDraft,
  getWorkingScene,
  importParticleEditorZip,
  listDrafts,
  listProjectEditorEffects,
  MAX_SCENE_BYTES,
  readDraft,
  readProjectEditorScene,
  renameDraft,
  resolveParticleEditorDataDir,
  saveDraft,
  saveEditedParticleEffect,
  saveWorkingScene,
  subscribeParticleEditorEvents,
} from './store.js';

const MAX_IMPORT_BODY = 90 * 1024 * 1024;
const MAX_SCENE_BODY = MAX_SCENE_BYTES + 16384;
const DRAFT_ROUTE_RE = /^drafts(?:\/([0-9a-f-]{36}))?$/i;

async function readJsonBody(
  request: IncomingMessage,
  limit: number
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) throw new ConsoleError('请求体超过大小限制。', 413);
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConsoleError('请求体不是有效的 JSON。');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConsoleError('请求体必须是 JSON 对象。');
  }
  return parsed as Record<string, unknown>;
}

export async function serveParticleEditor(url: URL, response: ServerResponse): Promise<boolean> {
  if (!url.pathname.startsWith('/particle-editor/')) return false;
  const relative =
    decodeURIComponent(url.pathname.slice('/particle-editor/'.length)) || 'effect.html';
  const bytes = readParticleEditorAsset(relative);
  if (!bytes) throw new ConsoleError('粒子编辑器资源不存在。', 404);
  response.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' blob:",
      "connect-src 'self' data: blob:",
      "worker-src 'self' blob:",
      "frame-src 'self'",
      "frame-ancestors 'self'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; ')
  );
  response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  response.writeHead(200, {
    'Content-Type':
      particleEditorMime[path.extname(relative).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': relative.startsWith('assets/') ? 'public, max-age=3600' : 'no-cache',
  });
  response.end(bytes);
  return true;
}

export async function handleParticleEditorApi(input: {
  request: IncomingMessage;
  response: ServerResponse;
  method: string;
  subpath: string;
  params: URLSearchParams;
  scopeKey: string;
  projectRoot?: string;
  json: (status: number, value: unknown) => void;
}): Promise<boolean> {
  const { request, response, method, subpath, params, scopeKey, projectRoot, json } = input;
  const dataDir = resolveParticleEditorDataDir(projectRoot);

  if (method === 'GET' && subpath === 'events') {
    subscribeParticleEditorEvents(scopeKey, dataDir, request, response);
    return true;
  }

  if (subpath === 'scene') {
    if (method === 'GET') {
      response.setHeader('Cache-Control', 'no-store');
      json(200, getWorkingScene(scopeKey, dataDir));
      return true;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(request, MAX_SCENE_BODY);
      const doc = body.scene ?? body;
      const source = body.source === 'cli' ? 'cli' : 'ui';
      const hint =
        body.hint && typeof body.hint === 'object' && !Array.isArray(body.hint)
          ? (body.hint as Record<string, unknown>)
          : {};
      json(200, saveWorkingScene(scopeKey, dataDir, doc, source, hint));
      return true;
    }
  }

  const draftMatch = DRAFT_ROUTE_RE.exec(subpath);
  if (draftMatch) {
    const id = draftMatch[1];
    if (!id && method === 'GET') {
      response.setHeader('Cache-Control', 'no-store');
      json(200, listDrafts(dataDir));
      return true;
    }
    if (!id && method === 'POST') {
      const body = await readJsonBody(request, MAX_SCENE_BODY);
      json(200, saveDraft(dataDir, undefined, body.name, body.scene));
      return true;
    }
    if (id && method === 'GET') {
      response.setHeader('Cache-Control', 'no-store');
      json(200, readDraft(dataDir, id));
      return true;
    }
    if (id && method === 'PUT') {
      const body = await readJsonBody(request, MAX_SCENE_BODY);
      json(200, saveDraft(dataDir, id, body.name, body.scene));
      return true;
    }
    if (id && method === 'PATCH') {
      const body = await readJsonBody(request, 16384);
      json(200, renameDraft(dataDir, id, body.name));
      return true;
    }
    if (id && method === 'DELETE') {
      json(200, deleteDraft(dataDir, id));
      return true;
    }
    throw new ConsoleError('不支持的草稿操作。', 405);
  }

  if (method === 'POST' && subpath === 'save-effect') {
    if (!projectRoot) {
      throw new ConsoleError('请先选择本地项目后再保存 .effect 粒子。', 400);
    }
    const body = await readJsonBody(request, MAX_IMPORT_BODY);
    const mode = body.mode === 'overwrite' ? 'overwrite' : 'save-as';
    json(
      200,
      saveEditedParticleEffect(projectRoot, {
        mode,
        slug: body.slug,
        targetPath: body.targetPath,
        entry: body.entry,
        duration: body.duration,
        files: body.files,
        studioScene: body.studioScene,
      })
    );
    return true;
  }

  if (method === 'POST' && subpath === 'import-zip') {
    if (!projectRoot) {
      throw new ConsoleError('请先选择本地项目后再导入特效包。', 400);
    }
    const body = await readJsonBody(request, MAX_IMPORT_BODY);
    if (typeof body.zipBase64 !== 'string' || !body.zipBase64) {
      throw new ConsoleError('缺少导入包内容。');
    }
    const zipBytes = Buffer.from(body.zipBase64, 'base64');
    json(200, await importParticleEditorZip(projectRoot, body.slug, zipBytes));
    return true;
  }

  if (method === 'GET' && subpath === 'project-effects') {
    if (!projectRoot) {
      json(200, { effects: [] });
      return true;
    }
    response.setHeader('Cache-Control', 'no-store');
    json(200, { effects: listProjectEditorEffects(projectRoot) });
    return true;
  }

  if (method === 'GET' && subpath === 'project-effects/scene') {
    if (!projectRoot) {
      throw new ConsoleError('请先选择本地项目。', 400);
    }
    const scenePath = params.get('path') || '';
    response.setHeader('Cache-Control', 'no-store');
    json(200, { scene: readProjectEditorScene(projectRoot, scenePath) });
    return true;
  }

  return false;
}
