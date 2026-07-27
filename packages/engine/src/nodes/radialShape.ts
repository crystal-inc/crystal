import {
  RADIAL_MIN_POINT_COUNT,
  RADIAL_MAX_POINT_COUNT,
} from '../geometry/radialShape';

/**
 * Parametric parameters shared by the `polygon` and `star` node types.
 *
 * ONE component discriminated by the NODE TYPE plus the presence of
 * `innerRatio`: absent ⇒ regular polygon, present ⇒ star (an inner vertex is
 * interleaved at `innerRatio × outerRadius`). This mirrors the 4.1 kernel's
 * `RadialShapeSpec` exactly, so a node's stored params feed straight into
 * `radialShapePoints` / `buildRadialContour` — the contour is DERIVED, never
 * baked into the document.
 */
export interface RadialShapeComponent {
  /** Number of outer points. A safe integer in `[3, 60]`. */
  pointCount: number;
  /**
   * Star inner-radius ratio. Absent/undefined ⇒ polygon. The persisted / import
   * model accepts the full `[0, 1]` (0 and 1 both valid); the authoring UI
   * narrows the control to `[0.001, 1]` so a fresh star never collapses.
   */
  innerRatio?: number;
}

// --- Default parametric params for freshly-created nodes ---

/** Default outer-point count for a fresh polygon (a triangle). */
export const DEFAULT_POLYGON_POINT_COUNT = 3;
/** Default outer-point count for a fresh star (a 5-pointed star). */
export const DEFAULT_STAR_POINT_COUNT = 5;

// --- Inner-ratio ranges ---

/** Persisted / import model floor for the inner ratio (exact 0 is valid). */
export const RADIAL_MIN_INNER_RATIO = 0;
/** Inner-ratio ceiling (shared by the persisted and authoring models). */
export const RADIAL_MAX_INNER_RATIO = 1;
/**
 * Authoring floor — the UI control never lets a star's inner ratio reach 0
 * (which would collapse it to a line). The persisted model still accepts 0.
 */
export const RADIAL_MIN_AUTHORING_INNER_RATIO = 0.001;

/** `true` ⇒ this component describes a star (has an inner ratio), else a polygon. */
export function isStarShape(component: RadialShapeComponent): boolean {
  return component.innerRatio !== undefined;
}

/** Persisted / import validity for a point count — a safe integer in `[3, 60]`. */
export function isValidRadialPointCount(pointCount: number): boolean {
  return (
    Number.isSafeInteger(pointCount) &&
    pointCount >= RADIAL_MIN_POINT_COUNT &&
    pointCount <= RADIAL_MAX_POINT_COUNT
  );
}

/**
 * Persisted / import validity for an inner ratio — `undefined` (polygon) or a
 * finite number in `[0, 1]`, exact 0 included.
 */
export function isPersistableInnerRatio(
  innerRatio: number | undefined,
): boolean {
  return (
    innerRatio === undefined ||
    (Number.isFinite(innerRatio) &&
      innerRatio >= RADIAL_MIN_INNER_RATIO &&
      innerRatio <= RADIAL_MAX_INNER_RATIO)
  );
}

/** Authoring validity for an inner ratio — a finite number in `[0.001, 1]`. */
export function isAuthoringInnerRatio(innerRatio: number): boolean {
  return (
    Number.isFinite(innerRatio) &&
    innerRatio >= RADIAL_MIN_AUTHORING_INNER_RATIO &&
    innerRatio <= RADIAL_MAX_INNER_RATIO
  );
}

/**
 * Authoring constructor for a validated radial-shape component. Omit
 * `innerRatio` for a polygon; pass it for a star. Throws `RangeError` when the
 * point count is outside `[3, 60]` or the star ratio is outside the authoring
 * range `[0.001, 1]` (exact 0 is rejected for authoring — the persisted model
 * still accepts it). Use this at the authoring boundary so a designer can never
 * construct a degenerate shape.
 */
export function createRadialShapeComponent(
  pointCount: number,
  innerRatio?: number,
): RadialShapeComponent {
  if (!isValidRadialPointCount(pointCount)) {
    throw new RangeError(
      `radialShape.pointCount ${pointCount} is outside the authoring range [${RADIAL_MIN_POINT_COUNT}, ${RADIAL_MAX_POINT_COUNT}]`,
    );
  }
  if (innerRatio !== undefined && !isAuthoringInnerRatio(innerRatio)) {
    throw new RangeError(
      `radialShape.innerRatio ${innerRatio} is outside the authoring range [${RADIAL_MIN_AUTHORING_INNER_RATIO}, ${RADIAL_MAX_INNER_RATIO}]`,
    );
  }
  return innerRatio === undefined ? { pointCount } : { pointCount, innerRatio };
}
