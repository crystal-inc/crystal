import {
  fitBoundsToViewport,
  getNodePositionBoundsInWorld,
  MIN_ZOOM,
  unionBounds,
  type ViewportState,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PasteViewport } from './pastePlacement';

/** Reveal the pasted roots once, after layout commits. Never zoom in. */
export function revealPastedSelection(
  graph: SceneGraphLike,
  ids: readonly string[],
  view: PasteViewport,
  viewport: ViewportState,
): ViewportState | undefined {
  const box = unionBounds(
    ids
      .filter((id) => graph.getNode(id))
      .map((id) => getNodePositionBoundsInWorld(graph, id)),
  );
  if (!box) return;
  const { bounds } = view;
  const { scale } = viewport;
  if (box.width > bounds.width || box.height > bounds.height) {
    const fitted = fitBoundsToViewport(
      box,
      { width: bounds.width * scale, height: bounds.height * scale },
      { minScale: MIN_ZOOM, maxScale: scale },
    );
    // The fit is measured from the view's own corner, which may not be the canvas's.
    return {
      ...fitted,
      x: fitted.x + bounds.x * scale + viewport.x,
      y: fitted.y + bounds.y * scale + viewport.y,
    };
  }
  // Move only the axes that clip the pasted selection, leaving a small
  // inset for selection handles, capped by the available room.
  const pan = (start: number, size: number, edge: number, span: number) => {
    const inset = Math.min(16 / scale, (span - size) / 2);
    if (start < edge) return edge - start + inset;
    if (start + size > edge + span) return edge + span - start - size - inset;
    return 0;
  };
  const dx = pan(box.x, box.width, bounds.x, bounds.width);
  const dy = pan(box.y, box.height, bounds.y, bounds.height);
  if (dx || dy)
    return { x: viewport.x + dx * scale, y: viewport.y + dy * scale, scale };
}
