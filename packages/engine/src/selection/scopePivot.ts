import type { Point } from '../geometry';
import type { Scope } from './types';

/**
 * The point a scope turns about — the centre of the selection box the USER SEES,
 * which is the AXIS-ALIGNED union of its members.
 *
 * MEASURED, and measured twice. Two rectangles sharing a 30° rotation, one a
 * square and one a long bar so the layout is lopsided, report a selection box of
 * 963.62 × 650.11 in the reference tool. That is the axis-aligned union of the
 * two turned rectangles to two decimals on both axes; the union measured in the
 * members' shared 30° frame is 986.32 × 300.00, which is nothing like it. A
 * second capture lets the pivot be solved directly and it lands on the centre of
 * the axis-aligned union. See `__tests__/selection/__goldens__/scopeTransforms.ts`.
 *
 * SO THE BOX DOES NOT TURN WITH THE SELECTION. An earlier reading of the audit
 * had it that a turned selection is drawn in its own frame, and this function
 * measured the union there. The principle behind that reading survives — a
 * selection must not swing about a point outside the box the user grabbed — but
 * the box was the wrong one, and the correction is what this now implements:
 * pivot and drawn box are both the axis-aligned union, so they agree by
 * construction rather than by two derivations happening to match.
 *
 * ONE CONSEQUENCE IS WORTH KNOWING. An axis-aligned box is remeasured against
 * axes that did not turn, so its centre is NOT carried along by the rotation it
 * anchors: turn a lopsided selection, release, and grab again, and the pivot has
 * moved. That is a property of the measured behaviour, not a defect introduced
 * here, and it is pinned in `rotateScope.test.ts` so nobody can quietly "fix" it
 * back to a frame that turns.
 *
 * `bounds` is expressed in the scope's PARENT space, which is where the rest of
 * the pipeline works. Under an unrotated ancestor that is the centre of the
 * world box the chrome draws, offset by the parent's position.
 *
 * Reads `bounds` and nothing else. Re-deriving the union from `members` would be
 * a second measurement of a quantity `resolveScopes` already published, and the
 * two would only disagree on the turned and mirrored cases nobody checks by
 * hand — so the ban is enforced by a test, not merely described.
 */
export function scopePivot(scope: Scope): Point {
  return {
    x: scope.bounds.x + scope.bounds.width / 2,
    y: scope.bounds.y + scope.bounds.height / 2,
  };
}
