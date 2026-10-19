import type { PageCanvasBackground } from '@repo/workspace';
import type { CanvasBackgroundPreferences } from '../stores/canvasPreferences';

/**
 * The background a page's canvas is drawn with: the page's own, when it has
 * one — document state every collaborator shares — else the reader's default.
 * One rule for the renderer, the shell around the canvas and the panel that
 * edits it, so the three cannot show different colours for one page.
 */
export function effectivePageCanvasBackground(
  page: { readonly canvasBackground: PageCanvasBackground | null } | undefined,
  readerDefault: CanvasBackgroundPreferences,
): CanvasBackgroundPreferences {
  return page?.canvasBackground ?? readerDefault;
}
