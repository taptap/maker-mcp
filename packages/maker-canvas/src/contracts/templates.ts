import type { CanvasNode, CanvasEdge } from './document.js';
import type { CanvasPlatformScope } from './platform.js';

export interface CanvasTemplateCoverPreview {
  label: string;
  /** Reference an existing template node as the cover preview source. */
  nodeId?: string;
  /** Dedicated cover image/spritesheet packed inside the template archive so workflow nodes stay clean. */
  assetPath?: string;
  /** Frame metadata when assetPath points to an animated spritesheet cover. */
  frameSetInfo?: CanvasNode['frameSetInfo'];
}

export interface CanvasWorkflowTemplate extends CanvasPlatformScope {
  id: string;
  name: string;
  revision: number;
  builtin?: boolean;
  isNew?: boolean;
  cliOnly?: boolean;
  skills?: string[];
  /** One-line "input → output" purpose shown on the library card and matched by search. */
  description?: string;
  /** Library filter; templates without one remain visible under 全部 and 我的模板. */
  category?: string;
  /** Card whose saved result represents the template; falls back to the default cover choice. */
  coverNodeId?: string;
  /** Optional multi-slot cover previews (up to 5 cards displayed side by side in the template list). */
  coverPreviews?: CanvasTemplateCoverPreview[];
  /** Optional dedicated cover image for templates without an image card (e.g. audio/video). */
  coverAssetPath?: string;
  /** Optional reader labels for illustrated rows, ordered from top to bottom. */
  previewChapters?: string[];
  workflowOverview?: string;
  /** Curated review views and final mesh shown only in the template preview. */
  modelExample?: 'voxel';
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface CanvasTemplateCoverAnimation {
  fps: number;
  frames: Array<{ x: number; y: number; width: number; height: number }>;
  /** Opt-in crisp pixel-art cover rendering (keeps native resolution & nearest-neighbor scaling). */
  pixelated?: boolean;
}

export interface CanvasTemplateSummary extends CanvasPlatformScope {
  id: string;
  name: string;
  description?: string;
  category?: string;
  revision: number;
  builtin?: boolean;
  isNew?: boolean;
  cliOnly?: boolean;
  skills?: string[];
  nodeCount: number;
  hasCover: boolean;
  coverPreviews?: Array<{ label: string; type?: 'image' | 'animation' }>;
  hasChapterPreview?: boolean;
  updatedAt: number;
}

export interface CanvasTemplatePage {
  presets: CanvasTemplateSummary[];
  items: CanvasTemplateSummary[];
  page: number;
  pageSize: number;
  total: number;
  skipped: number;
}
