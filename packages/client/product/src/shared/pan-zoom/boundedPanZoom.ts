type Point = Readonly<{ x: number; y: number }>;

/** A surface's view: content scaled about the surface centre, then moved by `offset` (CSS px). */
export type PanZoom = Readonly<{ scale: number; offset: Point }>;

/** How far a view may go: a scale range, and how far the content centre may leave the surface centre. */
export type PanZoomBounds = Readonly<{
  minScale: number;
  maxScale: number;
  maxOffset: Point;
}>;

export const INITIAL_PAN_ZOOM: PanZoom = { scale: 1, offset: { x: 0, y: 0 } };

const clamp = (value: number, limit: number) =>
  Math.max(-limit, Math.min(limit, value));

function bounded(
  view: PanZoom,
  offset: Point,
  scale: number,
  bounds: PanZoomBounds,
): PanZoom {
  const next = {
    x: clamp(offset.x, bounds.maxOffset.x),
    y: clamp(offset.y, bounds.maxOffset.y),
  };
  return next.x === view.offset.x &&
    next.y === view.offset.y &&
    scale === view.scale
    ? view
    : { scale, offset: next };
}

/** Moves the content by (dx, dy), stopping at the bounds. Returns `view` itself when it cannot move. */
export function panBy(
  view: PanZoom,
  dx: number,
  dy: number,
  bounds: PanZoomBounds,
): PanZoom {
  return bounded(
    view,
    { x: view.offset.x + dx, y: view.offset.y + dy },
    view.scale,
    bounds,
  );
}

/**
 * Scales by `factor` about `anchor` (relative to the surface centre), so the content point under the
 * anchor stays where it is, within the scale range and the travel bounds.
 */
export function zoomBy(
  view: PanZoom,
  factor: number,
  anchor: Point,
  bounds: PanZoomBounds,
): PanZoom {
  const scale = Math.max(
    bounds.minScale,
    Math.min(bounds.maxScale, view.scale * factor),
  );
  const ratio = scale / view.scale;
  return bounded(
    view,
    {
      x: anchor.x - (anchor.x - view.offset.x) * ratio,
      y: anchor.y - (anchor.y - view.offset.y) * ratio,
    },
    scale,
    bounds,
  );
}
