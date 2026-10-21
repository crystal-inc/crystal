import { viewportPoint, type ViewportPoint } from './program.ts';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RelativePoint {
  readonly coordinateSpace?: never;
  readonly x: number;
  readonly y: number;
}

export interface BoundsTarget {
  bounds(): Promise<Rect>;
}

export const CENTER: Readonly<RelativePoint> = Object.freeze({
  x: 0.5,
  y: 0.5,
});

function allFinite(values: readonly number[]): boolean {
  return values.every(Number.isFinite);
}

function assertRelativePoint(relative: RelativePoint): void {
  if ('coordinateSpace' in relative) {
    throw new Error(
      'Relative pointer point must not carry a coordinate space tag',
    );
  }
  if (!allFinite([relative.x, relative.y])) {
    throw new Error('Relative pointer point must be finite');
  }
  if (relative.x < 0 || relative.x > 1 || relative.y < 0 || relative.y > 1) {
    throw new Error('Relative pointer coordinates must be between 0 and 1');
  }
}

function assertBounds(bounds: Rect): void {
  if (!allFinite([bounds.x, bounds.y, bounds.width, bounds.height])) {
    throw new Error('Pointer target requires finite bounds');
  }
  if (bounds.width <= 0 || bounds.height <= 0) {
    throw new Error('Pointer target requires positive width and height');
  }
}

export function snapshotBounds(bounds: Rect): Readonly<Rect> {
  assertBounds(bounds);
  return Object.freeze({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  });
}

export function assertViewportPoint(point: ViewportPoint): void {
  if (point.coordinateSpace !== 'viewport') {
    throw new Error('Pointer point requires viewport coordinate space');
  }
  if (
    !Number.isSafeInteger(point.x) ||
    !Number.isSafeInteger(point.y) ||
    point.x < 0 ||
    point.y < 0
  ) {
    throw new Error(
      `Pointer point must use non-negative safe-integer viewport coordinates; received (${point.x}, ${point.y})`,
    );
  }
}

export function pointInBounds(
  bounds: Rect,
  relative: RelativePoint = CENTER,
): ViewportPoint {
  assertBounds(bounds);
  assertRelativePoint(relative);

  const point = viewportPoint(
    Math.round(bounds.x + bounds.width * relative.x),
    Math.round(bounds.y + bounds.height * relative.y),
  );
  assertViewportPoint(point);
  return point;
}

/** GPU/native projection and DOM rectangles can round the same screen point
 * differently. Ignore less than 1/1024 CSS px; authored model geometry stays exact. */
export function screenRectMatches(
  actual: Rect,
  expected: Partial<Rect>,
): boolean {
  return (Object.entries(expected) as [keyof Rect, number][]).every(
    ([field, value]) =>
      Number.isFinite(actual[field]) &&
      Number.isFinite(value) &&
      Math.abs(actual[field] - value) <= 1 / 1024,
  );
}
