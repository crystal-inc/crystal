import {
  concatAffine,
  invertAffine,
  isFiniteAffine,
  mapAffinePoint,
  type Affine2D,
} from './affine';
import { isFinitePoint, type Point } from './types';

/**
 * A placed rectangle: a local `width` × `height` box and the complete affine
 * that carries it into world space.
 *
 * Deliberately NOT a node id. The two things this compares — a concrete node
 * and a logical layer rendered by an instance — reach their geometry by
 * different routes (`nodeWorldAffine` vs. a resolved layer's `worldAffine`) and
 * only one of them has an id in the graph at all. Taking the placed box makes
 * the primitive answer the same question for both.
 */
export interface TransformBox {
  readonly worldAffine: Affine2D;
  readonly width: number;
  readonly height: number;
}

/** Whether a box has a finite, non-degenerate extent and a finite placement. */
function isMeasurable(box: TransformBox): boolean {
  return (
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    isFiniteAffine(box.worldAffine)
  );
}

/**
 * Clip a convex polygon to the half-plane where `signedDistance` is
 * non-negative — one Sutherland–Hodgman pass. Four passes against the parent's
 * own edges leave exactly the covered region.
 */
function clipToHalfPlane(
  polygon: readonly Point[],
  signedDistance: (point: Point) => number,
): Point[] {
  const clipped: Point[] = [];
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index]!;
    const previous = polygon[(index + polygon.length - 1) % polygon.length]!;
    const currentDistance = signedDistance(current);
    const previousDistance = signedDistance(previous);
    const crossing = (): Point => {
      const ratio = previousDistance / (previousDistance - currentDistance);
      return {
        x: previous.x + (current.x - previous.x) * ratio,
        y: previous.y + (current.y - previous.y) * ratio,
      };
    };
    if (currentDistance >= 0) {
      if (previousDistance < 0) clipped.push(crossing());
      clipped.push(current);
    } else if (previousDistance >= 0) {
      clipped.push(crossing());
    }
  }
  return clipped;
}

/** Unsigned area of a simple polygon, by the shoelace formula. */
function polygonArea(polygon: readonly Point[]): number {
  if (polygon.length < 3) return 0;
  let twiceArea = 0;
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index]!;
    const next = polygon[(index + 1) % polygon.length]!;
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

/**
 * The fraction of `parent`'s transform box that `child`'s transform box covers,
 * in `[0, 1]`.
 *
 * STRUCTURAL COVERAGE ONLY. Translation, ancestor transforms, rotation, skew
 * and flip all move the boxes and so all count; fill opacity, shape contour,
 * clipping paint, stroke, shadow and blur describe what is PAINTED and are
 * ignored — a fully transparent rectangle covers its parent exactly as much as
 * an opaque one does.
 *
 * The measurement is exact rather than an axis-aligned size comparison: the
 * child's four corners are mapped into the parent's LOCAL space, where the
 * parent is the plain rectangle `[0, width] × [0, height]`, and the child's
 * convex quad is clipped against it. Doing it in the parent's frame is what
 * makes a shared ancestor transform drop out of the answer, and what keeps a
 * rotated child from reporting the coverage of its bounding box.
 *
 * Fails closed at 0 for anything it cannot measure — a parent with no finite,
 * non-degenerate area, a placement that is not finite, or a parent whose affine
 * has collapsed and cannot be inverted.
 */
export function transformBoxCoverage(
  child: TransformBox,
  parent: TransformBox,
): number {
  if (!isMeasurable(child) || !isMeasurable(parent)) return 0;

  const parentArea = parent.width * parent.height;
  if (!(parentArea > 0)) return 0;

  let childToParent: Affine2D;
  try {
    childToParent = concatAffine(
      invertAffine(parent.worldAffine),
      child.worldAffine,
    );
  } catch {
    return 0;
  }
  if (!isFiniteAffine(childToParent)) return 0;

  const corners = [
    { x: 0, y: 0 },
    { x: child.width, y: 0 },
    { x: child.width, y: child.height },
    { x: 0, y: child.height },
  ].map((corner) => mapAffinePoint(childToParent, corner));
  if (!corners.every(isFinitePoint)) return 0;

  const covered = [
    (point: Point) => point.x,
    (point: Point) => parent.width - point.x,
    (point: Point) => point.y,
    (point: Point) => parent.height - point.y,
  ].reduce(clipToHalfPlane, corners as readonly Point[]);

  return Math.min(polygonArea(covered) / parentArea, 1);
}
