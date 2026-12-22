#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.dirname(scriptDir);

dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true });

const plan = {
  maker: true,
};

for (const arg of process.argv.slice(2)) {
  switch (arg) {
    case '--skip-native':
    case '-sn':
    case '--skip-server':
    case '-ss':
    case '--skip-proxy':
    case '-sp':
    case '--js-only':
    case '-jo':
      // Accepted as no-ops for workflow/script compatibility; this repo only bundles Maker.
      break;
    case '--skip-maker':
    case '-sm':
      plan.maker = false;
      break;
    default:
      throw new Error(`Unknown build option: ${arg}`);
  }
}

/** Run one Node script and preserve its exit status. */
function runNodeScript(relativePath, options = {}) {
  const result = spawnSync(process.execPath, [path.join(projectRoot, relativePath)], {
    cwd: options.cwd || projectRoot,
    env: options.env || process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (plan.maker) runNodeScript('scripts/bundle-maker.js');
