import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materializeLocalPreviewBuilder } from '../maker/preview/prepare.js';
import { MAKER_LIVE_DEV_BRIDGE_LUA } from '../maker/preview/liveDevBridge.js';

function findPython(): string | undefined {
  for (const candidate of ['python3', 'python']) {
    const check = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (check.status === 0) return candidate;
  }
  return undefined;
}

describe('localBuilder LazyMetaCache._resolve_path_to_uuid guard', () => {
  let root: string;
  let previousHome: string | undefined;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maker-local-builder-')));
    previousHome = process.env.TAPTAP_MAKER_HOME;
    process.env.TAPTAP_MAKER_HOME = path.join(root, 'home');
  });

  afterEach(() => {
    if (previousHome === undefined) delete process.env.TAPTAP_MAKER_HOME;
    else process.env.TAPTAP_MAKER_HOME = previousHome;
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('recovers from WinError 123 while scanning live-dev bridge, caches misses, and re-raises PermissionError/ValueError', () => {
    const python = findPython();
    if (!python) return;

    const builderPath = materializeLocalPreviewBuilder();
    const builderDir = path.dirname(builderPath);
    const projectDir = path.join(root, 'game');
    const sourceDir = path.join(projectDir, '.maker-preview', 'source');
    const liveDevDir = path.join(sourceDir, '.build', 'live-dev');
    const bridgePath = path.join(liveDevDir, '__maker_live_dev_bridge.lua');
    fs.mkdirSync(path.join(projectDir, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, '.project'), { recursive: true });
    fs.mkdirSync(liveDevDir, { recursive: true });
    fs.writeFileSync(bridgePath, MAKER_LIVE_DEV_BRIDGE_LUA, 'utf8');

    const harness = [
      'import importlib.util, json, pathlib, sys',
      `sys.path.insert(0, ${JSON.stringify(builderDir)})`,
      'orig_resolve = pathlib.Path.resolve',
      'class SimulatedWinError123(OSError):',
      '    winerror = 123',
      'winerror_calls = []',
      'def win_strict_resolve(self, *args, **kwargs):',
      '    text = str(self)',
      '    if text.endswith("ui/local.png") or text.endswith("ui\\\\local.png"):',
      '        raise PermissionError(13, "Permission denied", text)',
      '    if text.endswith("ui/bad-value.png") or text.endswith("ui\\\\bad-value.png"):',
      '        raise ValueError("unexpected value error")',
      '    if ":" in text and not (len(text) >= 2 and text[1] == ":" and ":" not in text[2:]):',
      '        winerror_calls.append(text)',
      '        raise SimulatedWinError123(22, "Invalid filename syntax", text)',
      '    return orig_resolve(self, *args, **kwargs)',
      'pathlib.Path.resolve = win_strict_resolve',
      'import project_builder',
      'from meta_cache import LazyMetaCache',
      'results = {}',
      'def fake_main():',
      '    cache = LazyMetaCache(enhanced_refs=True)',
      '    cache._fs_path_to_uuid["main.lua"] = "local-uuid-main"',
      '    cache._remote_path_to_uuid["official-res"] = {',
      '        "ui/icon.png": "remote-uuid-1",',
      '        "ui/local.png": "remote-uuid-shadow",',
      '        "ui/bad-value.png": "remote-uuid-shadow",',
      '        "[MakerLiveDev] cjson.encode error: ": "remote-colon-uuid",',
      '    }',
      '    source_file = ' + JSON.stringify(bridgePath),
      '    uuid_refs, alias_refs = cache._scan_file_refs(source_file)',
      '    results["bridge_scanned"] = isinstance(uuid_refs, set) and isinstance(alias_refs, set)',
      '    results["winerror_calls_after_scan"] = len(winerror_calls)',
      '    winerror_calls.clear()',
      '    results["colon_first"] = cache._resolve_path_to_uuid("[MakerLiveDev] unknown: ", source_file)',
      '    results["colon_calls_first"] = len(winerror_calls)',
      '    results["colon_second"] = cache._resolve_path_to_uuid("[MakerLiveDev] unknown: ", source_file)',
      '    results["colon_calls_second"] = len(winerror_calls)',
      '    results["remote_hit"] = cache._resolve_path_to_uuid("ui/icon.png", source_file)',
      '    try:',
      '        cache._resolve_path_to_uuid("ui/local.png", source_file)',
      '        results["permission_error"] = "swallowed"',
      '    except PermissionError as exc:',
      '        results["permission_error"] = f"PermissionError:{exc.errno}"',
      '    try:',
      '        cache._resolve_path_to_uuid("ui/bad-value.png", source_file)',
      '        results["value_error"] = "swallowed"',
      '    except ValueError:',
      '        results["value_error"] = "ValueError"',
      '    print(json.dumps(results))',
      'project_builder.main = fake_main',
      `spec = importlib.util.spec_from_file_location("maker_local_preview_builder", ${JSON.stringify(builderPath)})`,
      'mod = importlib.util.module_from_spec(spec)',
      'spec.loader.exec_module(mod)',
      `sys.argv = [${JSON.stringify(builderPath)}, "--source-root", ${JSON.stringify(projectDir)}, "--project", ${JSON.stringify(sourceDir)}]`,
      'try:',
      '    mod.main()',
      'except SystemExit as exc:',
      '    if exc.code not in (0, None):',
      '        sys.exit(exc.code)',
    ].join('\n');

    const run = spawnSync(python, ['-c', harness], { encoding: 'utf8' });
    expect(run.stderr).not.toContain('Traceback');
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout.trim());
    expect(parsed.bridge_scanned).toBe(true);
    expect(parsed.winerror_calls_after_scan).toBeGreaterThan(0);
    expect(parsed.colon_first).toBeNull();
    expect(parsed.colon_calls_first).toBe(1);
    expect(parsed.colon_second).toBeNull();
    expect(parsed.colon_calls_second).toBe(1);
    expect(parsed.remote_hit).toBe('remote-uuid-1');
    expect(parsed.permission_error).toBe('PermissionError:13');
    expect(parsed.value_error).toBe('ValueError');
  });
});
