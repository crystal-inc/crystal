/**
 * `EdgeValues<T>` — a value per rectangular edge, in the canonical
 * `top / right / bottom / left` order (CSS shorthand order).
 *
 * Dependency-neutral: this lives in `@repo/shared` so any layer can speak the
 * per-edge vocabulary without importing a domain package. It is the shared shell
 * behind per-side stroke weight (and any future per-edge value). It deliberately
 * does NOT model corner radius — corners (`topLeft / topRight / …`) are a
 * different axis than edges and keep their own tuple representation.
 */
export interface EdgeValues<T> {
  readonly top: T;
  readonly right: T;
  readonly bottom: T;
  readonly left: T;
}

/** The four edges, in canonical order. */
export const EDGE_KEYS = ['top', 'right', 'bottom', 'left'] as const;

export type Edge = (typeof EDGE_KEYS)[number];

/** Build an `EdgeValues<T>` with the same value on every side. */
export function uniformEdges<T>(value: T): EdgeValues<T> {
  return { top: value, right: value, bottom: value, left: value };
}

/** Map every edge through `fn`, preserving the edge order. */
export function mapEdges<T, U>(edges: EdgeValues<T>, fn: (value: T) => U): EdgeValues<U> {
  return {
    top: fn(edges.top),
    right: fn(edges.right),
    bottom: fn(edges.bottom),
    left: fn(edges.left),
  };
}

/**
 * Structural equality on two `EdgeValues<T>`. Compares each edge with `eq`
 * (default `Object.is`), so numeric edges compare by value and reference types
 * can supply a custom comparator.
 */
export function edgeValuesEqual<T>(
  a: EdgeValues<T>,
  b: EdgeValues<T>,
  eq: (x: T, y: T) => boolean = Object.is,
): boolean {
  return eq(a.top, b.top) && eq(a.right, b.right) && eq(a.bottom, b.bottom) && eq(a.left, b.left);
}
