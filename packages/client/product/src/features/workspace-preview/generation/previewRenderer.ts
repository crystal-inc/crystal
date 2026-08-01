import type { WorkspacePreviewRenderer } from './types';

/**
 * This host cannot bake workspace previews.
 *
 * Rendering a card means baking a SECOND document offscreen, which needs a
 * renderer that is not the one driving the on-screen scene. The browser gets
 * that for free — `previewRenderer.web.ts` allocates its own detached WebGL
 * canvas. The native host drives a single Metal `RenderHost` that owns the live
 * scene mirror, so it needs its own offscreen host before it can bake anything
 * without clobbering the document on screen. Loading a second WASM renderer
 * inside the webview would work and is exactly the kind of accident this file
 * exists to prevent.
 *
 * Absent means absent: existing previews still load and display, only
 * generation is unavailable.
 */
export function createWorkspacePreviewRenderer(): WorkspacePreviewRenderer | null {
  return null;
}
