import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT_PATH = join(process.cwd(), 'scripts', 'resolve-maker-version.js');

interface FakeNpmOptions {
  versionsMode?: 'json' | 'e404' | 'proxy-404' | 'timeout' | 'beta-only' | 'empty-no-tags';
  exactVersionMode?: 'normal' | 'proxy-404' | 'timeout' | 'empty-object';
  fallbackBetaMode?: 'normal' | 'e404' | 'timeout';
  fallbackAlphaHasVersions?: boolean;
  alphaProbeMarkerPath?: string;
}

function createFakeNpm(
  currentVersion: string,
  existingVersions: string[] = [currentVersion],
  versionsJson = JSON.stringify(existingVersions),
  maxDistTagQueries?: number,
  failDistTagQuery = false,
  options: FakeNpmOptions = {}
) {
  const dir = mkdtempSync(join(tmpdir(), 'maker-version-policy-'));
  const binDir = join(dir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const npmPath = join(binDir, 'npm');
  const distTagQueryCountPath = join(dir, 'dist-tag-query-count');
  const versionsMode = options.versionsMode ?? 'json';
  const exactVersionMode = options.exactVersionMode ?? 'normal';
  const fallbackBetaMode = options.fallbackBetaMode ?? 'normal';
  const fallbackAlphaHasVersions = options.fallbackAlphaHasVersions ?? false;
  const alphaProbeMarkerPath = options.alphaProbeMarkerPath ?? '';
  writeFileSync(
    npmPath,
    `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
const current = ${JSON.stringify(currentVersion)};
const existing = new Set(${JSON.stringify(existingVersions)});
const maxDistTagQueries = ${maxDistTagQueries ?? 'null'};
const failDistTagQuery = ${JSON.stringify(failDistTagQuery)};
const versionsMode = ${JSON.stringify(versionsMode)};
const exactVersionMode = ${JSON.stringify(exactVersionMode)};
const fallbackBetaMode = ${JSON.stringify(fallbackBetaMode)};
const fallbackAlphaHasVersions = ${JSON.stringify(fallbackAlphaHasVersions)};
const alphaProbeMarkerPath = ${JSON.stringify(alphaProbeMarkerPath)};
const distTagQueryCountPath = ${JSON.stringify(distTagQueryCountPath)};
if (args[0] !== 'view') {
  console.error('Unsupported npm command: ' + args.join(' '));
  process.exit(1);
}
const query = args[1] || '';
const field = args[2] || '';
if (query === '@taptap/maker-mcp' && field === 'versions') {
  if (versionsMode === 'e404') {
    console.log(JSON.stringify({ error: { code: 'E404', summary: 'Not Found', detail: 'Not in registry' } }));
    console.error('npm error code E404');
    process.exit(1);
  }
  if (versionsMode === 'proxy-404') {
    console.error('404 Not Found - proxy error');
    process.exit(1);
  }
  if (versionsMode === 'timeout') {
    console.error('npm error network timeout');
    process.exit(1);
  }
  if (versionsMode === 'beta-only' || versionsMode === 'empty-no-tags') {
    process.exit(0);
  }
  console.log(${JSON.stringify(versionsJson)});
  process.exit(0);
}
if (query === '@taptap/maker-mcp@beta' && field === 'versions') {
  if (fallbackBetaMode === 'e404') {
    console.log(JSON.stringify({ error: { code: 'E404', summary: 'Not Found', detail: 'beta tag missing' } }));
    console.error('npm error code E404');
    process.exit(1);
  }
  if (fallbackBetaMode === 'timeout') {
    console.error('npm error network timeout while probing @beta');
    process.exit(1);
  }
  if (versionsMode === 'beta-only') {
    console.log(${JSON.stringify(versionsJson)});
    process.exit(0);
  }
  process.exit(0);
}
if (query === '@taptap/maker-mcp@alpha' && field === 'versions') {
  if (alphaProbeMarkerPath) {
    fs.writeFileSync(alphaProbeMarkerPath, 'probed');
  }
  if (fallbackAlphaHasVersions) {
    console.log(${JSON.stringify(versionsJson)});
    process.exit(0);
  }
  process.exit(0);
}
if (query === '@taptap/maker-mcp@next' && field === 'versions') {
  process.exit(0);
}
if (
  (query === '@taptap/maker-mcp' ||
    query === '@taptap/maker-mcp@beta' ||
    query === '@taptap/maker-mcp@alpha') &&
  field.startsWith('dist-tags.')
) {
  if (versionsMode === 'beta-only' && query === '@taptap/maker-mcp') {
    process.exit(0);
  }
  if (failDistTagQuery) {
    console.error('npm ERR! network timeout while fetching dist-tag');
    process.exit(1);
  }
  if (maxDistTagQueries !== null) {
    let queryCount = 0;
    try {
      queryCount = Number(fs.readFileSync(distTagQueryCountPath, 'utf8')) || 0;
    } catch {}
    queryCount += 1;
    fs.writeFileSync(distTagQueryCountPath, String(queryCount));
    if (queryCount > maxDistTagQueries) {
      console.error('dist-tag queried too many times: ' + queryCount);
      process.exit(1);
    }
  }
  console.log(current);
  process.exit(0);
}
const versionMatch = /^@taptap\\/maker-mcp@(.+)$/.exec(query);
if (versionMatch && field === 'version') {
  if (exactVersionMode === 'proxy-404') {
    console.error('404 Not Found - reverse proxy');
    process.exit(1);
  }
  if (exactVersionMode === 'timeout') {
    console.error('npm error network timeout');
    process.exit(1);
  }
  if (exactVersionMode === 'empty-object') {
    console.log('{}');
    process.exit(0);
  }
  if (existing.has(versionMatch[1])) {
    console.log(JSON.stringify(versionMatch[1]));
    process.exit(0);
  }
  console.log(JSON.stringify({ error: { code: 'E404', summary: 'No match found for version ' + versionMatch[1] } }));
  console.error('npm error code E404');
  process.exit(1);
}
console.error('Unsupported npm view: ' + args.join(' '));
process.exit(1);
`,
    'utf8'
  );
  chmodSync(npmPath, 0o755);
  return binDir;
}

function runResolver(env: Record<string, string | undefined>) {
  return spawnSync('node', [SCRIPT_PATH], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...env,
      PATH: `${env.PATH}:${process.env.PATH || ''}`,
    },
    encoding: 'utf8',
  });
}

describe('Maker publish version policy', () => {
  it('allows auto-last-number beta publishing from dev feature branches', () => {
    const fakeBin = createFakeNpm('0.0.42', ['0.0.42']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/0.0.43-beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.43-beta.1');
  });

  it('allows manual publish from custom branches when version matches dist-tag', () => {
    const fakeBin = createFakeNpm('0.0.5-beta.1', ['0.0.5-beta.1']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'manual',
      MAKER_MANUAL_VERSION: '0.0.6-beta.1',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/0.0.6-beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.6-beta.1');
  });

  it('resolves beta auto-last-number to the next prerelease after the highest stable version', () => {
    const fakeBin = createFakeNpm('0.0.16', ['0.0.13', '0.0.14', '0.0.15', '0.0.16']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.17-beta.1');
  });

  it('increments beta prerelease numbers within the next stable version line', () => {
    const fakeBin = createFakeNpm('0.0.17-beta.1', ['0.0.13', '0.0.16', '0.0.17-beta.1']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.17-beta.2');
  });

  it('allows auto-last-number from the main release branch', () => {
    const fakeBin = createFakeNpm('0.0.5');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.6');
  });

  it('allows prerelease auto publishing from develop', () => {
    const fakeBin = createFakeNpm('0.0.30-beta.3', ['0.0.30', '0.0.30-beta.3']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'develop',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.31-beta.1');
  });

  it('allows stable auto publishing from any selected branch', () => {
    const fakeBin = createFakeNpm('0.0.30', ['0.0.30']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'dev/0.0.31-beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.31');
  });

  it('publishes the stable version after beta prereleases without skipping the patch', () => {
    const fakeBin = createFakeNpm('0.0.16', ['0.0.16', '0.0.17-beta.1', '0.0.17-beta.2']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.17');
  });

  it('uses the next prerelease base when a beta dist-tag lags behind stable versions', () => {
    const fakeBin = createFakeNpm('0.0.3', [
      '0.0.1-beta.1',
      '0.0.1-beta.2',
      '0.0.1',
      '0.0.2',
      '0.0.3',
      '0.0.4',
      '0.0.5',
    ]);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.6-beta.1');
  });

  it('accepts npm versions output as a single JSON string', () => {
    const fakeBin = createFakeNpm('0.0.5', ['0.0.5'], JSON.stringify('0.0.5'));
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.6-beta.1');
  });

  it('continues beta prerelease numbering when the current dist-tag is a prerelease', () => {
    const fakeBin = createFakeNpm('0.0.5-beta.1');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.5-beta.2');
  });

  it('rolls beta prerelease to the next stable line when a higher stable version exists', () => {
    const fakeBin = createFakeNpm('0.0.5-beta.1', ['0.0.5-beta.1', '0.0.6']);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.7-beta.1');
  });

  it('uses the highest stable version across major and minor lines for beta prereleases', () => {
    const fakeBin = createFakeNpm('0.0.17-beta.2', [
      '0.0.16',
      '0.0.17-beta.1',
      '0.0.17-beta.2',
      '0.1.0',
    ]);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.1.1-beta.1');
  });

  it('uses prerelease semantics for alpha and next tags', () => {
    const alphaBin = createFakeNpm('0.0.16', ['0.0.16']);
    const alphaResult = runResolver({
      PATH: alphaBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'alpha',
      GITHUB_REF_NAME: 'beta',
    });
    const nextBin = createFakeNpm('0.0.16', ['0.0.16']);
    const nextResult = runResolver({
      PATH: nextBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'next',
      GITHUB_REF_NAME: 'beta',
    });

    expect(alphaResult.status).toBe(0);
    expect(alphaResult.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.17-alpha.1');
    expect(nextResult.status).toBe(0);
    expect(nextResult.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.17-next.1');
  });

  it('queries the current dist-tag only once in auto mode', () => {
    const fakeBin = createFakeNpm('0.0.16', ['0.0.16'], JSON.stringify(['0.0.16']), 1);
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'beta',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.17-beta.1');
  });

  it('allows manual major or minor changes and flags approval requirement', () => {
    const fakeBin = createFakeNpm('0.0.5');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'manual',
      MAKER_MANUAL_VERSION: '0.1.0',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Current online @taptap/maker-mcp@latest version: 0.0.5');
    expect(result.stdout.match(/Current online @taptap\/maker-mcp@latest version/g)).toHaveLength(
      1
    );
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.1.0');
    expect(result.stdout).toContain('Major/minor changed: true');
  });

  it('does not require previous online confirmation for manual patch changes', () => {
    const fakeBin = createFakeNpm('0.0.5');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'manual',
      MAKER_MANUAL_VERSION: '0.0.6',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Resolved @taptap/maker-mcp version: 0.0.6');
    expect(result.stdout).toContain('Major/minor changed: false');
  });

  it('rejects manual beta publishes with stable versions before npm publish', () => {
    const fakeBin = createFakeNpm('0.0.5');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'manual',
      MAKER_MANUAL_VERSION: '0.0.6',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Manual beta publish requires a prerelease version');
  });

  it('rejects manual prerelease publishes when the version identifier does not match the tag', () => {
    const fakeBin = createFakeNpm('0.0.5-beta.1');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'manual',
      MAKER_MANUAL_VERSION: '0.0.6-beta.1',
      MAKER_NPM_TAG: 'alpha',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Manual alpha publish requires alpha prerelease version');
  });

  it('resolves initial latest and beta channel versions when a dist-tag does not exist yet', () => {
    const betaFirst = runResolver({
      PATH: createFakeNpm('', [], '[]', undefined, false, { versionsMode: 'e404' }),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/first-beta',
    });
    expect(betaFirst.status).toBe(0);
    expect(betaFirst.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0-beta.1');

    const latestFirst = runResolver({
      PATH: createFakeNpm('', ['1.0.0-beta.1', '1.0.0-beta.2']),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'dev/first-release',
    });
    expect(latestFirst.status).toBe(0);
    expect(latestFirst.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0');
  });

  it('aborts instead of guessing a lower version when querying dist-tag fails', () => {
    const fakeBin = createFakeNpm(
      '0.1.0-beta.2',
      ['0.0.42', '0.1.0-beta.1', '0.1.0-beta.2'],
      JSON.stringify(['0.0.42', '0.1.0-beta.1', '0.1.0-beta.2']),
      undefined,
      true
    );
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/0.1.0-beta',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Failed to query @taptap/maker-mcp@beta dist-tag from npm');
  });

  it('rejects manual latest publishes with prerelease versions before npm publish', () => {
    const fakeBin = createFakeNpm('0.0.5');
    const result = runResolver({
      PATH: fakeBin,
      MAKER_VERSION_MODE: 'manual',
      MAKER_MANUAL_VERSION: '0.0.6-beta.1',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Manual latest publish requires a stable version');
  });

  it('resolves first beta version on structured npm E404 and rejects unexpected versions payloads', () => {
    const e404First = runResolver({
      PATH: createFakeNpm('', [], '[]', undefined, false, { versionsMode: 'e404' }),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/first-beta',
    });
    expect(e404First.status).toBe(0);
    expect(e404First.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0-beta.1');

    const proxy404 = runResolver({
      PATH: createFakeNpm('', [], '[]', undefined, false, { versionsMode: 'proxy-404' }),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/first-beta',
    });
    expect(proxy404.status).toBe(1);
    expect(proxy404.stderr).toContain('Failed to query published versions for @taptap/maker-mcp');

    const emptyArray = runResolver({
      PATH: createFakeNpm('', [], '[]'),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/first-beta',
    });
    expect(emptyArray.status).toBe(1);
    expect(emptyArray.stderr).toContain('Unexpected published versions JSON payload');

    const emptyObject = runResolver({
      PATH: createFakeNpm('', [], '{}'),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/first-beta',
    });
    expect(emptyObject.status).toBe(1);
    expect(emptyObject.stderr).toContain('Unexpected published versions JSON payload');
  });

  it('aborts when exact version verification hits timeout, proxy 404, or unexpected JSON', () => {
    for (const exactVersionMode of ['timeout', 'proxy-404', 'empty-object'] as const) {
      const result = runResolver({
        PATH: createFakeNpm(
          '1.0.0-beta.1',
          ['1.0.0-beta.1'],
          JSON.stringify(['1.0.0-beta.1']),
          undefined,
          false,
          {
            exactVersionMode,
          }
        ),
        MAKER_VERSION_MODE: 'auto-last-number',
        MAKER_NPM_TAG: 'beta',
        GITHUB_REF_NAME: 'dev/1.0.0',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Failed to verify whether|Unexpected JSON payload/);
    }
  });

  it('resolves next beta and first latest when package only has beta dist-tag and no latest yet', () => {
    const nextBeta = runResolver({
      PATH: createFakeNpm(
        '1.0.0-beta.1',
        ['1.0.0-beta.1'],
        JSON.stringify(['1.0.0-beta.1']),
        undefined,
        false,
        { versionsMode: 'beta-only' }
      ),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/1.0.0',
    });
    expect(nextBeta.status).toBe(0);
    expect(nextBeta.stdout).toContain(
      'Current online @taptap/maker-mcp@beta version: 1.0.0-beta.1'
    );
    expect(nextBeta.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0-beta.2');

    const firstLatest = runResolver({
      PATH: createFakeNpm(
        '',
        ['1.0.0-beta.1'],
        JSON.stringify(['1.0.0-beta.1']),
        undefined,
        false,
        { versionsMode: 'beta-only' }
      ),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });
    expect(firstLatest.status).toBe(0);
    expect(firstLatest.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0');

    const emptyNoTags = runResolver({
      PATH: createFakeNpm('', [], '[]', undefined, false, { versionsMode: 'empty-no-tags' }),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'beta',
      GITHUB_REF_NAME: 'dev/first-beta',
    });
    expect(emptyNoTags.status).toBe(1);
    expect(emptyNoTags.stderr).toContain('Failed to parse published versions JSON');
  });

  it('continues fallback probing after structured E404 and aborts immediately on fallback network errors', () => {
    const markerDir = mkdtempSync(join(tmpdir(), 'maker-version-fallback-'));
    const e404AlphaMarker = join(markerDir, 'e404-alpha-probed');
    const continuedToAlpha = runResolver({
      PATH: createFakeNpm(
        '',
        ['1.0.0-alpha.1'],
        JSON.stringify(['1.0.0-alpha.1']),
        undefined,
        false,
        {
          versionsMode: 'empty-no-tags',
          fallbackBetaMode: 'e404',
          fallbackAlphaHasVersions: true,
          alphaProbeMarkerPath: e404AlphaMarker,
        }
      ),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });
    expect(continuedToAlpha.status).toBe(0);
    expect(existsSync(e404AlphaMarker)).toBe(true);
    expect(continuedToAlpha.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0');

    const timeoutAlphaMarker = join(markerDir, 'timeout-alpha-probed');
    const abortedOnTimeout = runResolver({
      PATH: createFakeNpm(
        '',
        ['1.0.0-alpha.1'],
        JSON.stringify(['1.0.0-alpha.1']),
        undefined,
        false,
        {
          versionsMode: 'empty-no-tags',
          fallbackBetaMode: 'timeout',
          fallbackAlphaHasVersions: true,
          alphaProbeMarkerPath: timeoutAlphaMarker,
        }
      ),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });
    expect(abortedOnTimeout.status).toBe(1);
    expect(existsSync(timeoutAlphaMarker)).toBe(false);
    expect(abortedOnTimeout.stdout).not.toContain('Resolved @taptap/maker-mcp version:');
    expect(abortedOnTimeout.stderr).toContain(
      'Failed to query published versions for @taptap/maker-mcp@beta from npm'
    );
  });

  it('promotes prerelease latest dist-tag to first stable version when no stable version exists yet', () => {
    const promoted = runResolver({
      PATH: createFakeNpm('1.0.0-beta.1', ['0.0.0-stage', '1.0.0-beta.1', '1.0.0-beta.2']),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });
    expect(promoted.status).toBe(0);
    expect(promoted.stdout).toContain('Resolved @taptap/maker-mcp version: 1.0.0');

    const degradedLatest = runResolver({
      PATH: createFakeNpm('1.0.1-beta.1', ['1.0.0', '1.0.1-beta.1']),
      MAKER_VERSION_MODE: 'auto-last-number',
      MAKER_NPM_TAG: 'latest',
      GITHUB_REF_NAME: 'main',
    });
    expect(degradedLatest.status).toBe(1);
    expect(degradedLatest.stderr).toContain(
      'auto-last-number requires a stable three-segment version'
    );
  });
});
