/**
 * WHICH WAY A RESIZE HANDLE PULLS, and therefore which way its cursor points.
 *
 * A handle used to be given a cursor by NAME — `n` always got `ns-resize`, `ne`
 * always `nesw-resize` — so the arrow sat on the screen's axes however the
 * selection was turned. On a box rotated 40° every cursor pointed somewhere the
 * edge does not go, and contradicted the handles drawn under it. There was no
 * angle in that decision to be wrong: there was no angle in it at all.
 *
 * The axis now comes from the box's own transformed corners — the same four
 * points the handles are placed on and hit-tested against — so a rotated, a
 * sheared and a nested-inside-a-turned-frame selection are all one case.
 *
 * NOT GUARDED BY THE CANONICAL-TRANSFORM RULE. The guard's own comment exempts
 * files that measure "angles of an input, not of a node's basis", and the
 * `atan2` here reads an angle OUT of corners `getRotatedCornersWorld` already
 * produced. It never builds a basis from an angle, and its only geometry input
 * is the canonical corners handed to it.
 */
import type { HandlePosition, Point } from '@repo/engine/geometry';
import { resizeCursorValue } from './arrowPairGlyph';
import {
  rotatedScreenCorners,
  screenBoxFromWorld,
  type ChromeWorldBox,
} from '../../rendering/helpers/selectionGeometry';

/**
 * Where each handle's axis sits relative to the box's own horizontal, in eighths
 * of a turn.
 *
 * Every axis is one of four, and each is a quarter or a half turn from the box's
 * local x axis: the side handles pull along the box's own axes, and the corner
 * handles bisect them. Opposite handles share an entry because the drawn pair is
 * double-ended — `n` and `s` are one line, not two.
 *
 * The corners are at ±45° from the box RATHER THAN along the box's true corner-
 * to-corner diagonal, and that is a decision. The diagonal of a 120 × 80 box is
 * 33.7°, and following it would make a wide frame's corner cursor nearly
 * horizontal — informative in principle, unlike every other design tool in
 * practice, and unrequested. ±45° is what the table this replaced produced, and
 * what Figma, Sketch and the platform's own `nwse-resize` all draw; the change
 * here is that it now turns with the box instead of being nailed to the screen.
 */
const HANDLE_OFFSET_RAD: Record<HandlePosition, number> = {
  e: 0,
  w: 0,
  n: Math.PI / 2,
  s: Math.PI / 2,
  se: Math.PI / 4,
  nw: Math.PI / 4,
  ne: -Math.PI / 4,
  sw: -Math.PI / 4,
};

/**
 * The angle, in radians, of the axis `position` resizes along, given the box's
 * four transformed screen corners in `[nw, ne, se, sw]` order.
 *
 * The box's own horizontal comes from its top edge — `nw → ne` — and everything
 * else is that plus a fixed offset. Reading ONE direction out of the corners and
 * deriving the rest is what keeps the eight answers consistent with each other:
 * measuring each handle's own edge independently would let a degenerate box give
 * `n` and `s` different lines.
 *
 * The direction's SIGN carries no meaning — the drawn pair has a head at both
 * ends — so callers may compare these angles modulo half a turn.
 *
 * A sheared box is answered from its top edge like any other, which is correct
 * rather than an approximation: the resize runs in a rotation-only frame that a
 * shear does not turn, so the axes are the same either way. See
 * `resizeCursorForWorldBox` for the measurement behind that.
 */
export function resizeCursorAngleRad(
  position: HandlePosition,
  corners: readonly [Point, Point, Point, Point],
): number {
  const nw = corners[0]!;
  const ne = corners[1]!;
  const horizontal = Math.atan2(ne.y - nw.y, ne.x - nw.x);
  return horizontal + HANDLE_OFFSET_RAD[position];
}

/**
 * The CSS `cursor` value for one handle of a box with these screen corners.
 *
 * Takes CORNERS rather than a box because the caller has already decided which
 * frame it is asking about, and that decision is not this function's to make —
 * see `resizeCursorForWorldBox`, which makes it.
 */
export function resizeCursorFor(
  position: HandlePosition,
  corners: readonly [Point, Point, Point, Point],
): string {
  return resizeCursorValue(resizeCursorAngleRad(position, corners));
}

/**
 * The cursor for one handle of a selection scope's WORLD box — the call a
 * gesture actually wants.
 *
 * WHICH FRAME is the question worth answering here, because there are two and
 * they are not the same box. A sheared element publishes a parallelogram, which
 * is what the selection outline is drawn as, but `resizeScope` does not resize
 * in it — `resizePolicyBox` bounds it in its rotation-only frame first, so the
 * drag runs in a RECTANGLE that is both a different shape and a different size.
 *
 * It turns out not to matter, and the reason is worth stating rather than
 * relying on. A resize axis is one of the box's own axes or a bisector of them,
 * so it is fixed by the box's ORIENTATION alone — its size and its shear cannot
 * move it. Shearing does not turn the top edge (MEASURED across rotations
 * 0/25/40/−70 × shears 0/±20/30/55: the top edge reads exactly the rotation in
 * all sixteen), and `resizePolicyBox` copies `rotation` through unchanged. So
 * both frames give the same angle and this can read whichever is at hand.
 *
 * A consequence still worth knowing: for a sheared element the drawn handles sit
 * on the parallelogram's corners while the drag runs in the rectangle's frame,
 * so the cursor agrees with the MOTION and not necessarily with the dots under
 * it. That disagreement predates this and is not ours to fix here.
 */
export function resizeCursorForWorldBox(
  position: HandlePosition,
  box: ChromeWorldBox,
  viewport: { x: number; y: number; scale: number },
): string {
  return resizeCursorFor(
    position,
    rotatedScreenCorners(screenBoxFromWorld(box, viewport)),
  );
}
