import type { Bounds } from '@repo/engine/geometry';
import type { CanvasSurface } from '@/features/editor/core/hooks';

/** A world box as px on the canvas surface. */
export function projectBox(surface: CanvasSurface, box: Bounds): Bounds {
  const a = surface.toSurface({ x: box.x, y: box.y });
  const b = surface.toSurface({ x: box.x + box.width, y: box.y + box.height });
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}

/** The view's zoom: surface px per world unit. */
export function surfaceScale(surface: CanvasSurface): number {
  return (
    surface.toSurface({ x: 1, y: 0 }).x - surface.toSurface({ x: 0, y: 0 }).x
  );
}
