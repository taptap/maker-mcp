import fs from 'node:fs';
import path from 'node:path';
import { getMakerHome } from '../storage.js';
import { writePrivateJson } from './protocol.js';

export type PreviewPillDock = 'left' | 'right';

export interface PreviewUiPrefs {
  pillFolded: boolean;
  pillDock: PreviewPillDock;
  pillY: number | null;
  updatedAt: number;
}

const DEFAULT_PREFS: PreviewUiPrefs = {
  pillFolded: false,
  pillDock: 'right',
  pillY: null,
  updatedAt: 0,
};

function prefsFilename(): string {
  return path.join(getMakerHome(), 'preview', 'ui-prefs.json');
}

function normalizePillY(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, value));
}

function normalizeRead(raw: unknown): PreviewUiPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PREFS };
  const candidate = raw as Record<string, unknown>;
  return {
    pillFolded: typeof candidate.pillFolded === 'boolean' ? candidate.pillFolded : false,
    pillDock: candidate.pillDock === 'left' ? 'left' : 'right',
    pillY: normalizePillY(candidate.pillY),
    updatedAt:
      typeof candidate.updatedAt === 'number' &&
      Number.isSafeInteger(candidate.updatedAt) &&
      candidate.updatedAt >= 0
        ? candidate.updatedAt
        : 0,
  };
}

export function readPreviewUiPrefs(): PreviewUiPrefs {
  try {
    const file = prefsFilename();
    if (fs.statSync(file).size <= 4096) {
      return normalizeRead(JSON.parse(fs.readFileSync(file, 'utf8')));
    }
  } catch {
    /* Missing or unreadable user preferences fall back to defaults. */
  }
  return { ...DEFAULT_PREFS };
}

export function savePreviewUiPrefs(patch: unknown): PreviewUiPrefs {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Invalid preview UI preferences payload.');
  }
  const input = patch as Record<string, unknown>;
  const current = readPreviewUiPrefs();
  const next: PreviewUiPrefs = { ...current };

  if (input.pillFolded !== undefined) {
    if (typeof input.pillFolded !== 'boolean') {
      throw new Error('pillFolded must be a boolean.');
    }
    next.pillFolded = input.pillFolded;
  }
  if (input.pillDock !== undefined) {
    if (input.pillDock !== 'left' && input.pillDock !== 'right') {
      throw new Error('pillDock must be "left" or "right".');
    }
    next.pillDock = input.pillDock;
  }
  if (input.pillY !== undefined) {
    if (
      input.pillY !== null &&
      (typeof input.pillY !== 'number' || !Number.isFinite(input.pillY))
    ) {
      throw new Error('pillY must be a finite number or null.');
    }
    next.pillY = normalizePillY(input.pillY);
  }
  next.updatedAt = Math.max(Date.now(), current.updatedAt + 1);

  writePrivateJson(prefsFilename(), next);
  return next;
}
