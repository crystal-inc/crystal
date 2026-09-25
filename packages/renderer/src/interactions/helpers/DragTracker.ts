/**
 * Generic pointer drag tracker — start point, delta, distance, threshold detection.
 *
 * Use it inside any pointer gesture that needs to answer: "how far has the
 * pointer moved since pointerdown?" or "has the user actually dragged, or
 * just clicked?". Compose as a field, never extend.
 */
import type { Point } from '@repo/engine/geometry';
import { MIN_DRAG_SCREEN_PX, MIN_DRAG_THRESHOLD } from '../../config';

/**
 * Has a press travelled far enough to be a drag? World deltas in, viewport
 * scale for the screen distance. Both floors must be passed: the screen one so
 * the answer does not depend on zoom, the world one as the minimum geometry.
 */
export function exceedsDragThreshold(
  dx: number,
  dy: number,
  viewportScale: number,
): boolean {
  const distance = Math.hypot(dx, dy);
  if (distance < MIN_DRAG_THRESHOLD) return false;
  if (!(viewportScale > 0) || !Number.isFinite(viewportScale)) return true;
  return distance * viewportScale >= MIN_DRAG_SCREEN_PX;
}

export interface DragInfo {
  startPoint: Point;
  currentPoint: Point;
  dx: number;
  dy: number;
  distance: number;
  /** True once `exceedsDragThreshold` held. Sticky for the lifetime of the drag. */
  pastThreshold: boolean;
}

export class DragTracker {
  private startPoint: Point | null = null;
  private crossedThreshold = false;

  begin(point: Point): void {
    this.startPoint = { x: point.x, y: point.y };
    this.crossedThreshold = false;
  }

  /** `point` in world units; `viewportScale` converts the travel to screen px. */
  update(point: Point, viewportScale: number): DragInfo | null {
    if (!this.startPoint) return null;
    const dx = point.x - this.startPoint.x;
    const dy = point.y - this.startPoint.y;
    if (!this.crossedThreshold && exceedsDragThreshold(dx, dy, viewportScale)) {
      this.crossedThreshold = true;
    }
    return {
      startPoint: this.startPoint,
      currentPoint: { x: point.x, y: point.y },
      dx,
      dy,
      distance: Math.hypot(dx, dy),
      pastThreshold: this.crossedThreshold,
    };
  }

  end(): void {
    this.startPoint = null;
    this.crossedThreshold = false;
  }

  get isActive(): boolean {
    return this.startPoint !== null;
  }

  get hasCrossedThreshold(): boolean {
    return this.crossedThreshold;
  }
}
