import type { WorkspacePreviewRenderer } from './types';
import { WebWorkspacePreviewRenderer } from './WebWorkspacePreviewRenderer';

/**
 * The browser bakes previews on its own detached WebGL canvas, so it never
 * competes with the editor's renderer for the on-screen surface.
 */
export function createWorkspacePreviewRenderer(): WorkspacePreviewRenderer | null {
  return new WebWorkspacePreviewRenderer();
}
