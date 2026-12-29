/**
 * Console Maker login recovery manager.
 *
 * Reuses the official Maker CLI auth-code browser login flow (`cliLogin.ts`) and
 * atomic private credential storage (`writePrivateJson`), so when local Maker
 * login is genuinely missing or expired, the console can recover through the
 * standard Maker login flow without exposing internal PAT concepts to users.
 */

import crypto from 'node:crypto';
import type http from 'node:http';
import {
  createCliLoginCode,
  getMakerCliLoginResultUrl,
  getMakerCliLoginUrl,
} from '../auth/cliLogin.js';
import { getManualMakerJwt } from '../auth/jwt.js';
import { getManualMakerPat } from '../auth/pat.js';
import { getMakerEnvironment, type MakerEnvironment } from '../config.js';
import { DEFAULT_SHORT_FETCH_TIMEOUT_MS } from '../fetchTimeout.js';
import { sanitizeDiagnosticValue } from '../server/diagnosticRedaction.js';
import { getPatPath, loadJwt, loadPat } from '../storage.js';
import { writePrivateJson } from '../system/privateJson.js';
import { ConsoleError } from './types.js';

export type MakerAuthSource = 'env_pat' | 'pat' | 'env_jwt' | 'jwt' | 'none';

export type MakerLoginSessionStatus = 'pending' | 'authorized' | 'expired' | 'cancelled' | 'error';

export interface MakerLoginSessionPublicView {
  id: string;
  env: MakerEnvironment;
  status: MakerLoginSessionStatus;
  authUrl: string;
  startedAt: string;
  updatedAt: string;
  error?: string;
}

export interface MakerAuthStatusSnapshot {
  authenticated: boolean;
  source: MakerAuthSource;
  envOverridden: boolean;
  env: MakerEnvironment;
  isIsolatedHome: boolean;
  loginSession: MakerLoginSessionPublicView | null;
}

interface InternalLoginSession {
  id: string;
  code: string;
  env: MakerEnvironment;
  status: MakerLoginSessionStatus;
  authUrl: string;
  startedAt: string;
  updatedAt: string;
  error?: string;
  controller: AbortController;
  timer?: NodeJS.Timeout;
  done: Promise<void>;
}

const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const LOGIN_POLL_INTERVAL_MS = 1200;

function resolveAuthSource(): {
  authenticated: boolean;
  source: MakerAuthSource;
  envOverridden: boolean;
} {
  if (getManualMakerPat()?.token?.trim()) {
    return { authenticated: true, source: 'env_pat', envOverridden: true };
  }
  if (loadPat()?.token?.trim()) {
    return { authenticated: true, source: 'pat', envOverridden: false };
  }
  if (getManualMakerJwt()?.token?.trim()) {
    return { authenticated: true, source: 'env_jwt', envOverridden: true };
  }
  if (loadJwt()?.token?.trim()) {
    return { authenticated: true, source: 'jwt', envOverridden: false };
  }
  return { authenticated: false, source: 'none', envOverridden: false };
}

function savePatSecurely(token: string, expiresAt?: string): void {
  const payload: Record<string, unknown> = {
    token,
    saved_at: new Date().toISOString(),
  };
  if (typeof expiresAt === 'string' && expiresAt.trim()) {
    payload.expires_at = expiresAt.trim();
  }
  writePrivateJson(getPatPath(), payload);
}

function extractPollOutcome(json: unknown): {
  status: string;
  token?: string;
  expiresAt?: string;
} {
  const root = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const nested =
    root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : root;
  const rawToken = nested.pat || nested.token || nested.access_token;
  const token = typeof rawToken === 'string' && rawToken.trim() ? rawToken.trim() : undefined;
  const rawStatus = nested.status || root.status;
  const status =
    typeof rawStatus === 'string' && rawStatus ? rawStatus : token ? 'authorized' : 'pending';
  const expiresAt = typeof nested.expires_at === 'string' ? nested.expires_at : undefined;
  return { status, token, expiresAt };
}

export class ConsoleMakerAuthManager {
  private readonly isIsolatedHome: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly pollIntervalMs: number;
  private readonly loginTimeoutMs: number;
  private activeSession: InternalLoginSession | null = null;
  private closed = false;

  constructor(options?: {
    isIsolatedHome?: boolean;
    fetchImpl?: typeof fetch;
    pollIntervalMs?: number;
    loginTimeoutMs?: number;
  }) {
    this.isIsolatedHome = Boolean(options?.isIsolatedHome);
    this.fetchImpl = options?.fetchImpl || fetch;
    this.pollIntervalMs = options?.pollIntervalMs ?? LOGIN_POLL_INTERVAL_MS;
    this.loginTimeoutMs = options?.loginTimeoutMs ?? LOGIN_TIMEOUT_MS;
  }

  private toPublicSession(
    session: InternalLoginSession | null
  ): MakerLoginSessionPublicView | null {
    if (!session) return null;
    return {
      id: session.id,
      env: session.env,
      status: session.status,
      authUrl: session.authUrl,
      startedAt: session.startedAt,
      updatedAt: session.updatedAt,
      ...(session.error ? { error: session.error } : {}),
    };
  }

  getStatus(projectRoot?: string): MakerAuthStatusSnapshot {
    const env = getMakerEnvironment(undefined, projectRoot);
    const { authenticated, source, envOverridden } = resolveAuthSource();
    return {
      authenticated,
      source,
      envOverridden,
      env,
      isIsolatedHome: this.isIsolatedHome,
      loginSession: this.toPublicSession(this.activeSession),
    };
  }

  startLogin(options?: { projectRoot?: string; force?: boolean }): MakerLoginSessionPublicView {
    if (this.closed) {
      throw new ConsoleError('工作台正在关闭，无法发起新的登录。', 503);
    }
    const env = getMakerEnvironment(undefined, options?.projectRoot);
    if (
      !options?.force &&
      this.activeSession &&
      this.activeSession.status === 'pending' &&
      this.activeSession.env === env
    ) {
      return this.toPublicSession(this.activeSession)!;
    }
    this.cancelLogin();

    const code = createCliLoginCode();
    const authUrl = getMakerCliLoginUrl(code, env);
    const now = new Date().toISOString();
    const controller = new AbortController();
    const session: InternalLoginSession = {
      id: crypto.randomUUID(),
      code,
      env,
      status: 'pending',
      authUrl,
      startedAt: now,
      updatedAt: now,
      controller,
      done: Promise.resolve(),
    };
    this.activeSession = session;
    session.done = this.pollSession(session);
    return this.toPublicSession(session)!;
  }

  cancelLogin(): MakerLoginSessionPublicView | null {
    const session = this.activeSession;
    if (!session) return null;
    if (session.status === 'pending') {
      session.status = 'cancelled';
      session.updatedAt = new Date().toISOString();
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = undefined;
      }
      session.controller.abort();
    }
    return this.toPublicSession(session);
  }

  async close(): Promise<void> {
    this.closed = true;
    const session = this.activeSession;
    if (session) {
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = undefined;
      }
      session.controller.abort();
      await session.done.catch(() => {});
    }
  }

  private async pollSession(session: InternalLoginSession): Promise<void> {
    const deadline = Date.now() + this.loginTimeoutMs;
    const resultUrl = getMakerCliLoginResultUrl(session.code, session.env);

    while (!this.closed && session.status === 'pending' && !session.controller.signal.aborted) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        session.status = 'expired';
        session.error = '浏览器登录授权已超时，请重新点击登录。';
        session.updatedAt = new Date().toISOString();
        return;
      }

      try {
        const requestController = new AbortController();
        const onAbort = () => requestController.abort();
        session.controller.signal.addEventListener('abort', onAbort, { once: true });
        const timeoutMs = Math.min(DEFAULT_SHORT_FETCH_TIMEOUT_MS, Math.max(1000, remaining));
        const timeout = setTimeout(() => requestController.abort(), timeoutMs);
        let response: Response;
        let text: string;
        try {
          response = await this.fetchImpl(resultUrl, {
            method: 'GET',
            redirect: 'error',
            headers: { Accept: 'application/json' },
            signal: requestController.signal,
          });
          if (
            session.controller.signal.aborted ||
            session.status !== 'pending' ||
            this.activeSession !== session
          ) {
            return;
          }
          text = await response.text();
        } finally {
          clearTimeout(timeout);
          session.controller.signal.removeEventListener('abort', onAbort);
        }

        if (
          session.controller.signal.aborted ||
          session.status !== 'pending' ||
          this.activeSession !== session
        ) {
          return;
        }

        let json: unknown = {};
        if (text) {
          try {
            json = JSON.parse(text);
          } catch {
            json = {};
          }
        }

        if (!response.ok) {
          if (response.status === 404 || response.status === 410) {
            session.status = 'expired';
            session.error = '本次登录授权已失效，请重新点击登录。';
            session.updatedAt = new Date().toISOString();
            return;
          }
          session.error = String(
            sanitizeDiagnosticValue(`等待授权响应异常（HTTP ${response.status}）`)
          );
          session.updatedAt = new Date().toISOString();
        } else {
          const outcome = extractPollOutcome(json);
          if (outcome.status === 'authorized') {
            if (!outcome.token) {
              session.status = 'error';
              session.error = '登录授权返回异常，请重试。';
              session.updatedAt = new Date().toISOString();
              return;
            }
            if (
              session.controller.signal.aborted ||
              session.status !== 'pending' ||
              this.activeSession !== session
            ) {
              return;
            }
            savePatSecurely(outcome.token, outcome.expiresAt);
            session.status = 'authorized';
            session.error = undefined;
            session.updatedAt = new Date().toISOString();
            return;
          }
          if (outcome.status === 'expired' || outcome.status === 'consumed') {
            session.status = 'expired';
            session.error = '本次登录授权已过期，请重新点击登录。';
            session.updatedAt = new Date().toISOString();
            return;
          }
          session.error = undefined;
          session.updatedAt = new Date().toISOString();
        }
      } catch {
        if (session.controller.signal.aborted || session.status !== 'pending') return;
        session.updatedAt = new Date().toISOString();
      }

      const waitMs = Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now()));
      if (waitMs <= 0) continue;
      await new Promise<void>((resolve) => {
        const onAbort = () => {
          if (session.timer) {
            clearTimeout(session.timer);
            session.timer = undefined;
          }
          resolve();
        };
        if (session.controller.signal.aborted) {
          resolve();
          return;
        }
        session.controller.signal.addEventListener('abort', onAbort, { once: true });
        session.timer = setTimeout(() => {
          session.timer = undefined;
          session.controller.signal.removeEventListener('abort', onAbort);
          resolve();
        }, waitMs);
        session.timer.unref?.();
      });
    }
  }
}

export async function handleMakerAuthRoute(input: {
  method: string;
  pathname: string;
  params: URLSearchParams;
  resolveProjectRoot: (projectKey?: string) => string | undefined;
  readBody: () => Promise<Record<string, unknown>>;
  json: (status: number, value: unknown) => void;
  manager: ConsoleMakerAuthManager;
  response?: http.ServerResponse;
}): Promise<boolean> {
  const { method, pathname, params, resolveProjectRoot, readBody, json, manager } = input;
  if (!pathname.startsWith('/api/maker-auth/')) return false;

  const subpath = pathname.slice('/api/maker-auth/'.length);

  if (method === 'GET' && (subpath === 'status' || subpath === 'login/status')) {
    const projectKey = params.get('project') || undefined;
    const projectRoot = resolveProjectRoot(projectKey);
    json(200, manager.getStatus(projectRoot));
    return true;
  }

  if (method === 'POST' && subpath === 'login/start') {
    const body = await readBody();
    const projectKey =
      typeof body.project === 'string' && body.project.trim()
        ? body.project.trim()
        : params.get('project') || undefined;
    const projectRoot = resolveProjectRoot(projectKey);
    const session = manager.startLogin({
      projectRoot,
      force: body.force === true,
    });
    json(200, {
      ok: true,
      session,
      status: manager.getStatus(projectRoot),
    });
    return true;
  }

  if (method === 'POST' && subpath === 'login/cancel') {
    await readBody();
    const session = manager.cancelLogin();
    json(200, { ok: true, session });
    return true;
  }

  throw new ConsoleError('Not found.', 404);
}
