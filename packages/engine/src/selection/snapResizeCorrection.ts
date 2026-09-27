import {
  boundsFromPoints,
  getRotatedCornersWorld,
  mapAffinePoint,
  IDENTITY_AFFINE,
  type Affine2D,
  type Bounds,
  type Point,
} from '../geometry';
import { reconcileSnapGuides } from '../snapping/reconcileSnapGuides';
import { MIN_RESIZE_SCALE } from './resizeScope';
import { computeResizeSnap } from '../snapping/computeResizeSnap';
import type { FreeEdges, SnapLine, SnapTarget } from '../snapping/types';
import type { ScopePlacement } from './types';

/** Nothing to correct: the identity, and no guide to draw. */
const NO_CORRECTION = { correction: IDENTITY_AFFINE, guides: [] as SnapLine[] };

/**
 * The correction a resize's matrix takes on the LEFT so the box it lands the
 * selection in sits on nearby snap targets — in WORLD space, alongside the
 * guides to draw.
 *
 * SNAPPING CORRECTS THE MATRIX, NOT THE PATCHES. It used to rewrite the finished
 * transforms: lift every patch into world space, measure their union, scale
 * `x`/`y`/`width`/`height` about the union's ORIGIN CORNER, and put them back.
 * That was a fourth scale-about-a-point, hand-written next to three that already
 * existed, and it repeated the corner-instead-of-centre mistake
 * `applyScopeTransform` documents. Returning a matrix means the composition
 * happens in the one place a matrix meets a member, so a snap cannot place an
 * element differently from the drag that produced it.
 *
 * THE CORRECTION IS A SCALE ABOUT A POINT, so it is only a legitimate thing to
 * compose while every box it will land on is WORLD-AXIS-ALIGNED. Applied to a
 * turned or sheared member an axis-aligned scale SHEARS it — a resize nobody
 * asked for, produced by a guide the user was only aiming at. That is one
 * precondition, stated once and answered here, in place of the two `rotation !==
 * 0` bail-outs that used to sit around the patch rewrite: those were the same
 * rule, but read as guards keeping wrong arithmetic out of sight rather than as
 * a property the correction genuinely needs.
 *
 * MEASURED OVER THE WHOLE SELECTION, ONE CORRECTION FOR ALL OF IT. Each scope
 * grows from its own anchor, but they are dragged by one handle and the box the
 * user watches for a guide is the union — so the union is what is snapped, and
 * every scope takes the same correction. A per-scope answer would put two frames
 * on two different guides from a single drag.
 *
 * Returns the identity and no guides when nothing is in range, which composes to
 * exactly the uncorrected matrix.
 */
export function snapResizeCorrection(
  placements: readonly ScopePlacement[],
  freeEdges: FreeEdges,
  targets: SnapTarget[],
  threshold: number,
  coupling: 'free' | 'uniform' = 'free',
): { readonly correction: Affine2D; readonly guides: SnapLine[] } {
  if (placements.length === 0 || !placements.every(isWorldAxisAligned)) {
    return NO_CORRECTION;
  }

  const landed = landedBounds(placements);
  const snapped = computeResizeSnap(
    landed,
    freeEdges,
    targets,
    threshold,
    coupling,
    {
      width:
        landed.width *
        Math.max(
          ...placements.map((p) => MIN_RESIZE_SCALE / Math.abs(p.matrix.a)),
        ),
      height:
        landed.height *
        Math.max(
          ...placements.map((p) => MIN_RESIZE_SCALE / Math.abs(p.matrix.d)),
        ),
    },
  );
  if (coupling === 'uniform') {
    return uniformCorrection(landed, snapped.bounds, snapped.guides, freeEdges);
  }

  // An axis with no extent has no ratio to grow from and keeps its factor at 1;
  // its origin can still be moved, which is what a centre or edge snap on the
  // other axis needs.
  const scaleX = landed.width === 0 ? 1 : snapped.bounds.width / landed.width;
  const scaleY =
    landed.height === 0 ? 1 : snapped.bounds.height / landed.height;

  return {
    correction: {
      a: scaleX,
      b: 0,
      c: 0,
      d: scaleY,
      tx: snapped.bounds.x - landed.x * scaleX,
      ty: snapped.bounds.y - landed.y * scaleY,
    },
    guides: snapped.guides,
  };
}

/**
 * Whether an axis-aligned correction can be composed onto this scope without
 * turning one of its boxes into a parallelogram.
 *
 * Two conditions. The scope's parent must place it in world space by a pure
 * TRANSLATION, or its box's axes are not the world's and the snap targets are
 * measured against the wrong ones. And every box the matrix will be composed
 * onto — carried descendants included, since they take the correction too — must
 * be unturned and unsheared. A MIRRORED box is fine: reflecting about its own
 * centre permutes its corners without turning it, and an axis-aligned scale
 * commutes with that.
 *
 * IT READS THE START TRANSFORMS, NOT THE RESULT, and that is sound rather than
 * lucky. The gesture's own matrix reaches this function too, through
 * `landedBounds`, which measures each scope's box as an axis-aligned rectangle.
 * For the scopes this predicate admits, the published selection box is also
 * axis-aligned: a multi-selection box is a world AABB, and an eligible lone
 * member has neither rotation nor shear. `selectionBoxPlacement` therefore
 * gives `resizeScope` an axis-aligned frame, so an unturned member composed with
 * this gesture's matrix is still unturned; a turned or sheared one never gets
 * this far.
 */
function isWorldAxisAligned({ scope }: ScopePlacement): boolean {
  const { a, b, c, d } = scope.parentWorld;
  if (a !== 1 || b !== 0 || c !== 0 || d !== 1) return false;
  return [...scope.members, ...scope.carried].every(
    (member) =>
      member.transform.rotation === 0 && (member.transform.skew ?? 0) === 0,
  );
}

/** The world box the gesture lands the whole selection in.
 *
 *  Each scope's box is measured through its own matrix and carried out to world
 *  space by its own parent, because two scopes can sit under different parents
 *  and the union only means anything in the space they share. Corners come from
 *  `getRotatedCornersWorld`, the canonical converter, rather than from a corner
 *  table written here. */
function landedBounds(placements: readonly ScopePlacement[]): Bounds {
  const points: Point[] = [];
  for (const { scope, matrix } of placements) {
    const { x, y, width, height } = scope.bounds;
    for (const corner of getRotatedCornersWorld(x, y, width, height, 0, 0)) {
      points.push(
        mapAffinePoint(scope.parentWorld, mapAffinePoint(matrix, corner)),
      );
    }
  }
  return boundsFromPoints(points);
}

/**
 * A proportional resize can honour only one axis's snap: the nearer one wins,
 * and its factor scales both axes about the point the resize anchors on.
 */
function uniformCorrection(
  landed: Bounds,
  snapped: Bounds,
  guides: SnapLine[],
  freeEdges: FreeEdges,
): { readonly correction: Affine2D; readonly guides: SnapLine[] } {
  const moveX = guides.some((g) => g.axis === 'x')
    ? axisSnapMove(landed.x, landed.width, snapped.x, snapped.width)
    : null;
  const moveY = guides.some((g) => g.axis === 'y')
    ? axisSnapMove(landed.y, landed.height, snapped.y, snapped.height)
    : null;
  const axis =
    moveX !== null && (moveY === null || moveX <= moveY)
      ? 'x'
      : moveY !== null
        ? 'y'
        : null;
  if (axis === null || (axis === 'x' ? landed.width : landed.height) === 0) {
    return NO_CORRECTION;
  }

  const factor =
    axis === 'x'
      ? snapped.width / landed.width
      : snapped.height / landed.height;
  const fixedX = fixedOnAxis(
    landed.x,
    landed.width,
    freeEdges.left,
    freeEdges.right,
  );
  const fixedY = fixedOnAxis(
    landed.y,
    landed.height,
    freeEdges.top,
    freeEdges.bottom,
  );
  return {
    correction: {
      a: factor,
      b: 0,
      c: 0,
      d: factor,
      tx: fixedX - fixedX * factor,
      ty: fixedY - fixedY * factor,
    },
    guides: reconcileSnapGuides(
      {
        x: fixedX + (landed.x - fixedX) * factor,
        y: fixedY + (landed.y - fixedY) * factor,
        width: landed.width * factor,
        height: landed.height * factor,
      },
      guides,
    ),
  };
}

/** How far a snap moved this axis's edges; 0 when it already sat on the target. */
function axisSnapMove(
  start: number,
  size: number,
  snappedStart: number,
  snappedSize: number,
): number {
  return Math.max(
    Math.abs(snappedStart - start),
    Math.abs(snappedStart + snappedSize - (start + size)),
  );
}

/** The coordinate a resize holds still on one axis: the opposite edge, or the centre. */
function fixedOnAxis(
  start: number,
  size: number,
  lowFree: boolean,
  highFree: boolean,
): number {
  if (lowFree === highFree) return start + size / 2;
  return highFree ? start : start + size;
}
