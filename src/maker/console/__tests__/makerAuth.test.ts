import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConsoleMakerAuthManager, handleMakerAuthRoute } from '../makerAuth.js';
import { loadPat } from '../../storage.js';

describe('ConsoleMakerAuthManager', () => {
  const originalEnv = process.env;
  let tempHome: string;

  beforeEach(() => {
    tempHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maker-auth-test-')));
    process.env = {
      ...originalEnv,
      TAPTAP_MAKER_HOME: tempHome,
      TAPTAP_MCP_ENV: 'production',
    };
    delete process.env.MAKER_PAT;
    delete process.env.PAT;
    delete process.env.MAKER_JWT;
    delete process.env.JWT;
  });

  afterEach(() => {
    process.env = originalEnv;
    fs.rmSync(tempHome, { recursive: true, force: true });
  });

  test('reports unauthenticated status without leaking any secret fields', () => {
    const manager = new ConsoleMakerAuthManager({ isIsolatedHome: true });
    const status = manager.getStatus();
    expect(status).toEqual({
      authenticated: false,
      source: 'none',
      envOverridden: false,
      env: 'production',
      isIsolatedHome: true,
      loginSession: null,
    });
  });

  test('polls official CLI auth result and persists PAT automatically on authorization', async () => {
    let calls = 0;
    const fetchMock = jest.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ status: 'pending' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          data: {
            status: 'authorized',
            pat: 'pat_from_browser_login',
            expires_at: '2027-01-01T00:00:00Z',
          },
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const manager = new ConsoleMakerAuthManager({
      fetchImpl: fetchMock,
      pollIntervalMs: 10,
      loginTimeoutMs: 5000,
    });

    const session = manager.startLogin();
    expect(session.status).toBe('pending');
    expect(session.authUrl).toMatch(/^https:\/\/maker\.taptap\.cn\/pat-tokens\?code=/);

    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const snap = manager.getStatus();
      if (snap.loginSession?.status === 'authorized') break;
      await new Promise((r) => setTimeout(r, 15));
    }

    const finalSnap = manager.getStatus();
    expect(finalSnap.authenticated).toBe(true);
    expect(finalSnap.source).toBe('pat');
    expect(finalSnap.loginSession?.status).toBe('authorized');
    expect(JSON.stringify(finalSnap)).not.toContain('pat_from_browser_login');
    expect(loadPat()?.token).toBe('pat_from_browser_login');
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(tempHome, 'pat.json')).mode & 0o777).toBe(0o600);
    }
    await manager.close();
  });

  test('supports official login route dispatch, cancel, and rejects removed manual PAT route', async () => {
    const fetchMock = jest.fn(
      async () => new Response(JSON.stringify({ status: 'pending' }), { status: 200 })
    ) as unknown as typeof fetch;
    const manager = new ConsoleMakerAuthManager({
      fetchImpl: fetchMock,
      pollIntervalMs: 500,
      loginTimeoutMs: 5000,
    });

    const responses: Array<{ status: number; value: unknown }> = [];
    const json = (status: number, value: unknown) => {
      responses.push({ status, value });
    };

    const started = await handleMakerAuthRoute({
      method: 'POST',
      pathname: '/api/maker-auth/login/start',
      params: new URLSearchParams(),
      resolveProjectRoot: () => undefined,
      readBody: async () => ({}),
      json,
      manager,
    });
    expect(started).toBe(true);
    expect(responses[0]?.status).toBe(200);

    const cancelled = await handleMakerAuthRoute({
      method: 'POST',
      pathname: '/api/maker-auth/login/cancel',
      params: new URLSearchParams(),
      resolveProjectRoot: () => undefined,
      readBody: async () => ({}),
      json,
      manager,
    });
    expect(cancelled).toBe(true);
    expect(manager.getStatus().loginSession?.status).toBe('cancelled');

    await expect(
      handleMakerAuthRoute({
        method: 'POST',
        pathname: '/api/maker-auth/pat/save',
        params: new URLSearchParams(),
        resolveProjectRoot: () => undefined,
        readBody: async () => ({ pat: 'manual' }),
        json,
        manager,
      })
    ).rejects.toMatchObject({ status: 404 });

    await manager.close();
  });

  test('does not persist stale PAT when a cancelled session resolves response.text() late', async () => {
    let resolveLateBody!: (text: string) => void;
    let bodyReadStarted!: () => void;
    const bodyReadPromise = new Promise<void>((resolve) => {
      bodyReadStarted = resolve;
    });
    const fetchMock = jest.fn(async () => {
      return {
        ok: true,
        status: 200,
        text: () => {
          bodyReadStarted();
          return new Promise<string>((resolve) => {
            resolveLateBody = resolve;
          });
        },
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const manager = new ConsoleMakerAuthManager({
      fetchImpl: fetchMock,
      pollIntervalMs: 500,
      loginTimeoutMs: 5000,
    });

    manager.startLogin();
    await bodyReadPromise;

    // Cancel the in-flight session while response.text() is still pending
    manager.cancelLogin();
    expect(manager.getStatus().loginSession?.status).toBe('cancelled');

    // Now the stale poll response body finally arrives with an authorized PAT
    resolveLateBody(
      JSON.stringify({
        data: {
          status: 'authorized',
          pat: 'pat_from_cancelled_session',
          expires_at: '2027-01-01T00:00:00Z',
        },
      })
    );
    await new Promise((r) => setTimeout(r, 30));

    expect(loadPat()).toBeNull();
    expect(manager.getStatus().authenticated).toBe(false);
    expect(manager.getStatus().loginSession?.status).toBe('cancelled');
    await manager.close();
  });

  test('falls back read-only to default ~/.taptap-maker/pat.json when TAPTAP_MAKER_HOME is isolated outside test mode', () => {
    const fakeHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maker-fake-homedir-')));
    try {
      const defaultMakerDir = path.join(fakeHome, '.taptap-maker');
      fs.mkdirSync(defaultMakerDir, { recursive: true });
      fs.writeFileSync(
        path.join(defaultMakerDir, 'pat.json'),
        JSON.stringify({ token: 'pat_from_default_home' }),
        'utf8'
      );
      const homedirSpy = jest.spyOn(os, 'homedir').mockReturnValue(fakeHome);

      // In test mode (JEST_WORKER_ID set), isolated home does NOT fall back to host default home
      expect(loadPat()).toBeNull();

      // Outside test mode, isolated TAPTAP_MAKER_HOME stays isolated by default,
      // and only reuses default ~/.taptap-maker/pat.json when TAPTAP_MAKER_REUSE_DEFAULT_AUTH=1.
      const savedWorker = process.env.JEST_WORKER_ID;
      const savedNodeEnv = process.env.NODE_ENV;
      const savedReuse = process.env.TAPTAP_MAKER_REUSE_DEFAULT_AUTH;
      delete process.env.JEST_WORKER_ID;
      process.env.NODE_ENV = 'production';
      delete process.env.TAPTAP_MAKER_REUSE_DEFAULT_AUTH;
      try {
        expect(loadPat()).toBeNull();
        process.env.TAPTAP_MAKER_REUSE_DEFAULT_AUTH = '1';
        expect(loadPat()?.token).toBe('pat_from_default_home');
        expect(fs.existsSync(path.join(tempHome, 'pat.json'))).toBe(false);
      } finally {
        if (savedWorker !== undefined) process.env.JEST_WORKER_ID = savedWorker;
        if (savedNodeEnv !== undefined) process.env.NODE_ENV = savedNodeEnv;
        else delete process.env.NODE_ENV;
        if (savedReuse !== undefined) process.env.TAPTAP_MAKER_REUSE_DEFAULT_AUTH = savedReuse;
        else delete process.env.TAPTAP_MAKER_REUSE_DEFAULT_AUTH;
        homedirSpy.mockRestore();
      }
    } finally {
      fs.rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
