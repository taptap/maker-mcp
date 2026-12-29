import fs from 'node:fs';
import path from 'node:path';

declare const __MAKER_PARTICLE_EDITOR_ASSETS__: Record<string, string> | undefined;
declare const __MAKER_EFFECT_EDITOR_SCRIPT__: string | undefined;

export function readParticleEditorAsset(relative: string): Buffer | undefined {
  if (
    !relative ||
    relative.split('/').some((part) => !part || part === '.' || part === '..') ||
    relative.includes('\\') ||
    relative.includes('\0')
  ) {
    return undefined;
  }

  if (relative === 'effect-app.js' && typeof __MAKER_EFFECT_EDITOR_SCRIPT__ !== 'undefined') {
    return Buffer.from(__MAKER_EFFECT_EDITOR_SCRIPT__, 'utf8');
  }

  if (typeof __MAKER_PARTICLE_EDITOR_ASSETS__ !== 'undefined') {
    const value = Object.prototype.hasOwnProperty.call(__MAKER_PARTICLE_EDITOR_ASSETS__, relative)
      ? __MAKER_PARTICLE_EDITOR_ASSETS__[relative]
      : undefined;
    return value === undefined ? undefined : Buffer.from(value, 'base64');
  }

  const root =
    typeof __dirname === 'string'
      ? path.join(__dirname, 'web')
      : path.join(path.dirname(path.resolve(process.argv[1])), 'particleEditor', 'web');
  const filename = path.join(root, relative);
  try {
    const realRoot = fs.realpathSync(root);
    if (
      fs.lstatSync(filename).isFile() &&
      fs.realpathSync(filename).startsWith(realRoot + path.sep)
    ) {
      return fs.readFileSync(filename);
    }
  } catch {
    /* Missing static assets return 404. */
  }
  return undefined;
}

export const particleEditorMime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.lua': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};
