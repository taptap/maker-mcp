import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materializeLocalPreviewBuilder } from '../maker/preview/prepare.js';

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

  test('handles Windows-style OSError from Path.resolve on non-path Lua strings without failing scan', () => {
    const python = findPython();
    if (!python) return;

    const builderPath = materializeLocalPreviewBuilder();
    const builderDir = path.dirname(builderPath);
    const projectDir = path.join(root, 'game');
    const sourceDir = path.join(projectDir, '.maker-preview', 'source');
    const liveDevDir = path.join(sourceDir, '.build', 'live-dev');
    fs.mkdirSync(path.join(projectDir, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, '.project'), { recursive: true });
    fs.mkdirSync(liveDevDir, { recursive: true });

    const harness = [
      'import importlib.util, json, pathlib, sys',
      `sys.path.insert(0, ${JSON.stringify(builderDir)})`,
      'orig_resolve = pathlib.Path.resolve',
      'def win_strict_resolve(self, *args, **kwargs):',
      '    text = str(self)',
      '    if ":" in text and not (len(text) >= 2 and text[1] == ":" and ":" not in text[2:]):',
      '        raise OSError(123, "Invalid filename syntax", text)',
      '    return orig_resolve(self, *args, **kwargs)',
      'pathlib.Path.resolve = win_strict_resolve',
      'import project_builder',
      'from meta_cache import LazyMetaCache',
      'results = {}',
      'def fake_main():',
      '    cache = LazyMetaCache(enhanced_refs=True)',
      '    cache._remote_path_to_uuid["official-res"] = {"ui/icon.png": "remote-uuid-1"}',
      '    source_file = ' + JSON.stringify(path.join(liveDevDir, '__maker_live_dev_bridge.lua')),
      '    results["invalid_colon"] = cache._resolve_path_to_uuid("[MakerLiveDev] cjson.encode error: ", source_file)',
      '    results["invalid_colon_cached"] = cache._resolve_path_to_uuid("[MakerLiveDev] cjson.encode error: ", source_file)',
      '    results["remote_hit"] = cache._resolve_path_to_uuid("ui/icon.png", source_file)',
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
    expect(JSON.parse(run.stdout.trim())).toEqual({
      invalid_colon: null,
      invalid_colon_cached: null,
      remote_hit: 'remote-uuid-1',
    });
  });
});
