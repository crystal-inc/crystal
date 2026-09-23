import type { Point } from './geometry.ts';

export const APPROACH_DURATION_MS = 120;
export const DRAG_MS_PER_PIXEL = 2;
export const DRAG_MIN_DURATION_MS = 180;
export const DRAG_MAX_DURATION_MS = 900;
export const DOUBLE_CLICK_PAUSE_MS = 50;
// Exceeds ProseMirror's 20 ms DOM-observer settling window while keeping
// repeated real-input cursor movement fast.
export const KEYBOARD_SEQUENCE_INTERVAL_MS = 24;
export const LONG_PRESS_HOLD_MS = 600;
export const WHEEL_SCROLL_DURATION_MS = 100;

function assertFinitePoint(point: Point): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error('Motion profile requires a finite point');
  }
}

export function euclideanLength(start: Point, end: Point): number {
  assertFinitePoint(start);
  assertFinitePoint(end);
  return Math.hypot(end.x - start.x, end.y - start.y);
}

function durationForLength(length: number): number {
  return Math.min(
    DRAG_MAX_DURATION_MS,
    Math.max(DRAG_MIN_DURATION_MS, Math.round(length * DRAG_MS_PER_PIXEL)),
  );
}

export function dragDuration(start: Point, end: Point): number {
  return durationForLength(euclideanLength(start, end));
}

export function dragThroughDurations(
  points: readonly Point[],
): readonly number[] {
  if (points.length < 2) {
    throw new Error('Drag path requires at least two points');
  }

  const lengths = points
    .slice(1)
    .map((point, index) => euclideanLength(points[index] as Point, point));
  const totalLength = lengths.reduce((total, length) => total + length, 0);
  if (totalLength === 0) {
    throw new Error('Drag path requires at least one non-zero segment');
  }

  const totalDuration = durationForLength(totalLength);
  const finalNonZeroIndex = lengths.findLastIndex((length) => length > 0);
  let allocated = 0;
  let cumulativeLength = 0;
  const durations = lengths.map((length, index) => {
    if (length === 0) return 0;
    if (index === finalNonZeroIndex) return totalDuration - allocated;

    cumulativeLength += length;
    const duration =
      Math.round((totalDuration * cumulativeLength) / totalLength) - allocated;
    allocated += duration;
    return duration;
  });
  return Object.freeze(durations);
}
