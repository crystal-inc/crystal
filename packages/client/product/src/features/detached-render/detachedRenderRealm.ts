import type { LocalAgentEditorWorkObserver } from '@repo/api-contracts/local-ai/helper';
import type { UsedFontUsage } from '@repo/engine/nodes';
import type { createRasterByteSource, SceneRasterizerV1 } from '@repo/renderer';
import type { DetachedPngComposer } from '@repo/renderer/render-core/browserCandidateRuntime';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { SceneFonts } from './scene/sceneFonts';

/**
 * Where a detached render runs: the editor's thread or a host worker. It owns a rasterizer
 * (a render-core of its own) and reaches the document's fonts and images only through these
 * functions, so the same job runs unchanged in either.
 */
export interface DetachedRenderRealm {
  readonly rasterizer: SceneRasterizerV1;
  loadFonts(usages: readonly UsedFontUsage[]): Promise<SceneFonts>;
  /** The open document's image bytes by key; `undefined` when it cannot load one. */
  images(key: string): Promise<Uint8Array | undefined>;
  /** Present in a realm that hands resource bytes to its rasterizer without bundling them. */
  readonly createRasterByteSource?: typeof createRasterByteSource;
  /** The open canvas, on the editor's thread only: a look may borrow what it already draws. */
  readonly liveCanvas?: CanvasSession;
  readonly pngComposer?: DetachedPngComposer;
  readonly signal?: AbortSignal;
  readonly observer?: LocalAgentEditorWorkObserver;
}
