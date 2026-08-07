import {
  boundsFromPoints,
  concatAffine,
  mapAffinePoint,
  mapAffineVector,
  rotationAffine,
  scaleAffine,
  translateAffine,
  type Affine2D,
  type Bounds,
  type HandlePosition,
  type Point,
} from '../geometry';
import { memberCorners } from './memberCorners';
import type { Scope } from './types';

/** Which way each handle pushes its box. `0` = that axis is not dragged. */
const HANDLE_DIRECTION: Record<
  HandlePosition,
  { readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 }
> = {
  nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 },
  w:  { x: -1, y: 0 },                      e:  { x: 1, y: 0 },
  sw: { x: -1, y: 1 },  s: { x: 0, y: 1 },  se: { x: 1, y: 1 },
};

/**
 * Smallest magnitude a returned scale factor may have.
 *
 * NOT a taste threshold — it is what keeps a routine gesture off an exception.
 * Dragging a handle exactly onto its anchor asks for a factor of zero, and a
 * zero factor makes the matrix singular: composed onto a member the result
 * decomposes to a skew of ±90°, which `decodeCanonicalSkew` REJECTS rather than
 * clamps, so the write would throw in the middle of the drag.
 *
 * Chosen eight orders of magnitude above where the composed matrix actually
 * stops inverting (a factor near `1e-12` is where `isPersistableSkew` starts
 * refusing), and small enough that a scope collapsed to it is sub-pixel at any
 * usable zoom — the user sees the selection vanish to a line, which is what they
 * asked for, and the next pixel of travel mirrors it.
 */
export const MIN_RESIZE_SCALE = 1e-4;

/**
 * The matrix a resize gesture applies to a scope — a scale about a fixed point,
 * expressed in the scope's parent space.
 *
 * IT KNOWS NOTHING ABOUT THE KEYBOARD. It knows three things: where the box
 * grows from (`anchor`), whether the axes are coupled (`coupling`), and which
 * way the box the handles ride is turned (`boxDeg`). Which key means which
 * belongs to the gesture layer, so re-mapping a modifier never reaches the
 * geometry.
 *
 * MEASURED IN THE BOX THE HANDLES RIDE. `handle: 'e'` means the east edge of the
 * box the user grabbed, and `boxDeg` — from {@link selectionBoxDeg}, which owns
 * the rule and its evidence — says which way that box is turned. It is 0 for
 * every multi-element selection, whatever the members share, and the element's
 * own angle when the selection is a single element. `delta` arrives in the
 * scope's PARENT space, the same space as the returned matrix and as everything
 * else the module exchanges, and is projected into the box's frame here so a
 * caller cannot forget a conversion that is invisible on an unturned selection.
 *
 * WHERE THE BOX ITSELF COMES FROM. At `boxDeg === 0` it is `scope.bounds`, the
 * union `resolveScopes` already published — re-deriving it would be a second
 * measurement of one quantity, and the two would only disagree on the skewed and
 * mirrored cases nobody checks by hand. A turned box has no published counterpart
 * (`bounds` is the AABB, a different box), so that case measures the members in
 * the frame; it is only ever reached for a lone element, where the union is that
 * one member.
 *
 * MEMBERS TURNED RELATIVE TO THE BOX COME OUT SHEARED, and that is the measured
 * result, not an edge case to defend against: stretching a multi-element
 * selection along the drawn box's axes turns a member sitting at an angle inside
 * it into a parallelogram, which is why the model carries `skew` and why
 * `applyScopeTransform` decomposes instead of assigning a width. A lone element
 * is never sheared, because its box is its own.
 *
 * AT AND BEYOND ZERO EXTENT. Dragging a handle past its anchor inverts the
 * factor and MIRRORS the selection; `applyScopeTransform` reads that back as
 * `flipHorizontal`, so nothing is lost and nothing needs clamping. Exactly zero
 * is the one value refused: a factor whose magnitude falls under
 * {@link MIN_RESIZE_SCALE} is pushed out to it, keeping its sign (and taking the
 * positive one at exactly zero, where there is no sign to keep). An axis whose
 * start extent is zero has no ratio to grow from and is left at 1.
 *
 * The guarantee has one honest limit. It keeps the SCOPE's factor away from
 * zero; a member already stored within floating-point distance of degenerate —
 * its own skew at the very edge of what `isPersistableSkew` accepts — can still
 * decompose past the boundary once shrunk. That is a pre-existing state of the
 * document, and no gesture matrix can repair it.
 */
export function resizeScope(
  scope: Scope,
  input: {
    readonly handle: HandlePosition;
    readonly delta: Point;
    readonly anchor: 'opposite' | 'center';
    readonly coupling: 'free' | 'uniform';
    /** Angle of the box the handles ride, in the scope's parent space. */
    readonly boxDeg: number;
  },
): Affine2D {
  const toBoxFrame = rotationAffine(-input.boxDeg);
  const box = handleBox(scope, input.boxDeg, toBoxFrame);
  const direction = HANDLE_DIRECTION[input.handle];
  const drag = mapAffineVector(toBoxFrame, input.delta);
  // Anchoring the centre spends the drag on BOTH sides, so the box grows twice
  // as fast for the same travel.
  const reach = input.anchor === 'center' ? 2 : 1;

  let factorX = axisFactor(box.width, direction.x * drag.x * reach);
  let factorY = axisFactor(box.height, direction.y * drag.y * reach);

  if (input.coupling === 'uniform') {
    // One factor for both axes. Which one: the axis the user pushed hardest, in
    // ratio terms. An axis this handle does not drag reports exactly 1 and can
    // never win, so an edge handle always drives from the axis it moves — while
    // a CORNER, which moves both, follows whichever the drag actually favoured
    // instead of always deferring to X and going dead when the travel is
    // vertical.
    const driving = Math.abs(factorX - 1) >= Math.abs(factorY - 1) ? factorX : factorY;
    factorX = driving;
    factorY = driving;
  }

  const fixed: Point = {
    x: anchorOnAxis(box.x, box.width, input.anchor === 'center' ? 0 : direction.x),
    y: anchorOnAxis(box.y, box.height, input.anchor === 'center' ? 0 : direction.y),
  };

  // Read right to left: into the box's frame, onto the fixed point, scale, back
  // off the fixed point, back out to parent space. Drop the trip back and the
  // selection is left measured in a frame the document does not use. At
  // `boxDeg === 0` both rotations are the identity and the whole matrix is a
  // plain scale about a point, exactly as written.
  return concatAffine(
    rotationAffine(input.boxDeg),
    concatAffine(
      translateAffine(fixed.x, fixed.y),
      concatAffine(
        scaleAffine(awayFromZero(factorX), awayFromZero(factorY)),
        concatAffine(translateAffine(-fixed.x, -fixed.y), toBoxFrame),
      ),
    ),
  );
}

/** The box the handles ride, expressed in its own frame. See the note on
 *  `resizeScope` for why the axis-aligned case reads the published union
 *  instead of measuring one of its own. */
function handleBox(scope: Scope, boxDeg: number, toBoxFrame: Affine2D): Bounds {
  if (boxDeg === 0) return scope.bounds;
  return boundsFromPoints(
    scope.members
      .flatMap(memberCorners)
      .map((corner) => mapAffinePoint(toBoxFrame, corner)),
  );
}

/**
 * How much longer this axis gets, as a ratio.
 *
 * `growth` already carries the handle's direction, so an axis the handle does
 * not drag contributes zero and falls out at 1 without a branch of its own. An
 * extent of zero has no ratio to grow from.
 */
function axisFactor(extent: number, growth: number): number {
  return extent === 0 ? 1 : (extent + growth) / extent;
}

/** The coordinate held still on one axis: the far edge when the handle pushes,
 *  the middle when it does not. */
function anchorOnAxis(origin: number, extent: number, direction: -1 | 0 | 1): number {
  if (direction > 0) return origin;
  if (direction < 0) return origin + extent;
  return origin + extent / 2;
}

/** Keep a factor out of the singular neighbourhood of zero without changing
 *  which way it points. `-0 < 0` is false, so an exact zero takes the positive
 *  floor. */
function awayFromZero(factor: number): number {
  if (Math.abs(factor) >= MIN_RESIZE_SCALE) return factor;
  return factor < 0 ? -MIN_RESIZE_SCALE : MIN_RESIZE_SCALE;
}
