import { fitBoundsToViewport, type ViewportState } from '@repo/engine/geometry';
import {
  getVisibleContentBounds,
  type SceneGraphLike,
} from '@repo/engine/scene';

export interface WorkspacePreviewFraming {
  width: number;
  height: number;
  fillRatio: number;
  maxScale: number;
}

/**
 * The deterministic camera a workspace card is rendered through.
 *
 * Framing is derived from the page's own painted extent, never from the
 * editor's current viewport, so the same document always produces the same
 * card. `maxScale` keeps a nearly-empty page framed instead of magnifying one
 * small shape to fill the tile; `minScale: 0` lets a very large page shrink as
 * far as it needs to fit.
 */
export function workspacePreviewViewport(
  graph: SceneGraphLike | null,
  framing: WorkspacePreviewFraming,
): ViewportState {
  const bounds = graph === null ? null : getVisibleContentBounds(graph);
  if (bounds === null) {
    // An empty page has no content to centre on; park the origin mid-tile so
    // the export is a clean background rather than an arbitrary corner.
    return { x: framing.width / 2, y: framing.height / 2, scale: 1 };
  }
  return fitBoundsToViewport(
    bounds,
    { width: framing.width, height: framing.height },
    { fillRatio: framing.fillRatio, maxScale: framing.maxScale, minScale: 0 },
  );
}
