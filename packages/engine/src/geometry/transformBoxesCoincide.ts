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

/**
 * How far, in the PARENT's own local units, a corner may sit from where it would
 * have to be for the two boxes to count as the same rectangle.
 *
 * It absorbs two different things. The arithmetic is the small one: this answer
 * is reached through a matrix inversion and a composition, so a box authored to
 * sit exactly on another lands a few ulps away. The real one is AUTHORING NOISE
 * — an imported design rounded to hundredths, an auto-layout size that resolved
 * to a fraction, a rectangle drawn by hand onto 199.98. Those are the same
 * rectangle to everyone looking at them, and a rule that said otherwise would
 * read as arbitrary: the same-looking pair would need a double click in one
 * document and not in another.
 *
 * Half a unit is chosen to stay INVISIBLE rather than to stay ungrabbable. The
 * tempting alternative — deriving it from the grab affordance, so the slack is
 * exactly the rim nobody could click — was rejected because the rim is measured
 * in world units and the affordance in screen pixels, which would make the rule
 * depend on zoom and the same document behave differently as you scrolled into
 * it. At half a unit the exposed rim is under the grab padding at any zoom a
 * person works at, so the two answers agree anyway, without the coupling.
 */
const COINCIDENT_CORNER_SLACK = 0.5;

/** Whether a box has a finite, non-degenerate extent and a finite placement. */
function isMeasurable(box: TransformBox): boolean {
  return (
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    box.width > 0 &&
    box.height > 0 &&
    isFiniteAffine(box.worldAffine)
  );
}

function isSamePoint(actual: Point, expected: Point): boolean {
  return (
    Math.abs(actual.x - expected.x) <= COINCIDENT_CORNER_SLACK &&
    Math.abs(actual.y - expected.y) <= COINCIDENT_CORNER_SLACK
  );
}

/**
 * Whether `child` occupies EXACTLY the same rectangle as `parent`.
 *
 * Not "mostly", and not "covers": the same size, the same turn, the same place.
 * A box one pixel short does not coincide, and neither does one that is larger,
 * offset, turned, sheared or mirrored — a larger box that merely contains the
 * other is refused too, because containing is not being.
 *
 * The question is asked in the PARENT's local space, where the parent is the
 * plain rectangle `[0, width] × [0, height]`: the child's four corners are
 * mapped there and compared, in order, against the parent's own. Working in the
 * parent's frame is what makes a shared ancestor transform drop out of the
 * answer — two boxes carried together stay coincident wherever they are carried
 * — and comparing corners IN ORDER is what refuses a mirror, which lands on the
 * same four points with two of them exchanged.
 *
 * Structural only: translation, ancestor transforms, rotation, skew and flip all
 * move the boxes and so all count; fill opacity, shape contour, clipping paint,
 * stroke, shadow and blur describe what is PAINTED and are ignored.
 *
 * Fails closed for anything it cannot measure — a box with no finite,
 * non-degenerate area, a placement that is not finite, or a parent whose affine
 * has collapsed and cannot be inverted. Two degenerate boxes are refused rather
 * than reported equal.
 */
export function transformBoxesCoincide(
  child: TransformBox,
  parent: TransformBox,
): boolean {
  if (!isMeasurable(child) || !isMeasurable(parent)) return false;

  let childToParent: Affine2D;
  try {
    childToParent = concatAffine(
      invertAffine(parent.worldAffine),
      child.worldAffine,
    );
  } catch {
    return false;
  }
  if (!isFiniteAffine(childToParent)) return false;

  const corners = [
    { x: 0, y: 0 },
    { x: child.width, y: 0 },
    { x: child.width, y: child.height },
    { x: 0, y: child.height },
  ].map((corner) => mapAffinePoint(childToParent, corner));
  if (!corners.every(isFinitePoint)) return false;

  const expected = [
    { x: 0, y: 0 },
    { x: parent.width, y: 0 },
    { x: parent.width, y: parent.height },
    { x: 0, y: parent.height },
  ];
  return corners.every((corner, index) =>
    isSamePoint(corner, expected[index]!),
  );
}
