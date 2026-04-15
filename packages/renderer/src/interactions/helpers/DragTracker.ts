/**
 * Generic pointer drag tracker — start point, delta, distance, threshold detection.
 *
 * Use it inside any pointer gesture that needs to answer: "how far has the
 * pointer moved since pointerdown?" or "has the user actually dragged, or
 * just clicked?". Compose as a field, never extend.
 */
import type { Point } from '@repo/engine/geometry';
import { MIN_DRAG_THRESHOLD } from '../../config';

export interface DragInfo {
  startPoint: Point;
  currentPoint: Point;
  dx: number;
  dy: number;
  distance: number;
  /** True once |dx| or |dy| exceeds the threshold. Sticky for the lifetime of the drag. */
  pastThreshold: boolean;
}

export class DragTracker {
  private startPoint: Point | null = null;
  private crossedThreshold = false;
  private readonly threshold: number;

  constructor(threshold: number = MIN_DRAG_THRESHOLD) {
    this.threshold = threshold;
  }

  begin(point: Point): void {
    this.startPoint = { x: point.x, y: point.y };
    this.crossedThreshold = false;
  }

  update(point: Point): DragInfo | null {
    if (!this.startPoint) return null;
    const dx = point.x - this.startPoint.x;
    const dy = point.y - this.startPoint.y;
    if (!this.crossedThreshold && (Math.abs(dx) >= this.threshold || Math.abs(dy) >= this.threshold)) {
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
