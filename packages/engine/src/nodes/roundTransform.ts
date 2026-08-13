import type { TransformComponent } from './types';

/**
 * Rounds x, y, width, height to whole integers (pixel snapping).
 * Rotation and skew are left untouched — they are angles, not pixels, and a
 * whole degree is not a meaningful quantum for either.
 *
 * Accepts a full or partial transform (from updateComponent partials).
 *
 * A POSITIVE EXTENT NEVER ROUNDS AWAY. Rounding is the only step that can turn
 * a box that exists into one that does not, and a node stored at width or
 * height 0 is a TRAP rather than a small node: it advertises no resize handles
 * and no rotate corners (`buildSelectionHitGeometry` returns empty geometry for
 * a zero dimension), and a gesture measuring how much longer an axis should get
 * has no ratio to grow from, so nothing on the canvas can give it its size back
 * — only the properties panel can. Any gesture can ask for this; a resize
 * dragged onto its own anchor is simply the easiest way.
 *
 * So a value that arrives ABOVE zero leaves at or above one, while an extent
 * that is genuinely zero stays zero — the caller meant it, and a node whose
 * extent was already nought is not made bigger by a write that did not touch
 * it. Node types whose geometry must stay exact (`transformWritePrecision:
 * 'exact'` — lines and arrows, whose canonical form is a zero-height polyline)
 * never reach this function at all, so nothing here can round their fractional
 * geometry or inflate their height.
 */
export function roundTransform<T extends Partial<TransformComponent>>(t: T): T {
  const result = { ...t };
  if (result.x !== undefined) result.x = Math.round(result.x);
  if (result.y !== undefined) result.y = Math.round(result.y);
  if (result.width !== undefined) result.width = roundExtent(result.width);
  if (result.height !== undefined) result.height = roundExtent(result.height);
  return result;
}

/** Snap one extent to whole pixels without letting a positive one reach zero. */
export function roundExtent(extent: number): number {
  return extent > 0 ? Math.max(1, Math.round(extent)) : Math.round(extent);
}
