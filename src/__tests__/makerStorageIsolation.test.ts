import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearPat, loadPat, savePat } from '../maker/storage.js';

describe('Maker storage TAPTAP_MAKER_HOME isolation', () => {
  const originalEnv = process.env;
  let tempRoot: string;

  beforeEach(() => {
    process.env = { ...originalEnv };
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-storage-iso-'));
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('does not fall back to or delete legacy ~/.maker-pat when TAPTAP_MAKER_HOME is set', () => {
    const fakeHome = path.join(tempRoot, 'home');
    const isolatedMakerHome = path.join(tempRoot, 'isolated-maker-home');
    fs.mkdirSync(fakeHome, { recursive: true });
    fs.mkdirSync(isolatedMakerHome, { recursive: true });

    const legacyPatPath = path.join(fakeHome, '.maker-pat');
    fs.writeFileSync(legacyPatPath, 'legacy-stale-token', 'utf8');
    jest.spyOn(os, 'homedir').mockReturnValue(fakeHome);

    process.env.TAPTAP_MAKER_HOME = isolatedMakerHome;
    expect(loadPat()).toBeNull();

    savePat({ token: 'isolated-token' });
    expect(loadPat()?.token).toBe('isolated-token');

    clearPat();
    expect(loadPat()).toBeNull();
    expect(fs.existsSync(legacyPatPath)).toBe(true);
  });

  test('still reads legacy ~/.maker-pat when using default Maker home', () => {
    const fakeHome = path.join(tempRoot, 'home');
    fs.mkdirSync(fakeHome, { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.maker-pat'), 'legacy-default-token', 'utf8');
    jest.spyOn(os, 'homedir').mockReturnValue(fakeHome);
    delete process.env.TAPTAP_MAKER_HOME;

    expect(loadPat()?.token).toBe('legacy-default-token');
  });
});
