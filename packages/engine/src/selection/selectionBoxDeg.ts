import type { Scope } from './types';

/**
 * The one selection whose box is drawn TURNED: exactly one element.
 *
 * MEASURED. A single rectangle at 45° is drawn on a diamond, handles on its own
 * edges. Two rectangles sharing a 30° rotation are drawn axis-aligned — the
 * panel still reports `Rotation 30`, and the box still does not turn. So the
 * rule is about the SELECTION's cardinality, not about whether its members
 * happen to agree on an angle.
 *
 * IT IS NOT `scopes[i].members.length === 1`. Two turned elements in two
 * different frames are two one-member scopes, and each of them IS drawn its own
 * box (probe R5: the number of boxes equals the number of scopes) — but both of
 * those boxes are axis-aligned, because the selection holds two elements. A
 * per-scope reading of this rule would turn each of them and grow each member
 * along its own axis, when what the user is dragging is a pair of upright boxes.
 *
 * Exported so the two consumers that need it share ONE predicate rather than
 * re-deriving the cardinality rule: {@link selectionBoxDeg}, which answers it
 * against the gesture's start snapshot, and the renderer's chrome, which answers
 * it against the LIVE (presence-aware) transforms — the same question asked of
 * two different instants, which is exactly why the angle itself is not published
 * from here for both.
 */
export function isSingleElementSelection(scopes: readonly Scope[]): boolean {
  return scopes.length === 1 && scopes[0]!.members.length === 1;
}

/**
 * The angle of the box the selection handles ride, for a WHOLE selection,
 * measured in the scopes' parent space.
 *
 * A resize scales the box the user grabbed along ITS OWN axes, so this is the
 * one input that says which axes those are. It is a property of the selection
 * and not of a single scope, which is why it is derived here once and handed to
 * every scope's matrix rather than each of them answering it again.
 *
 * TWO ANSWERS, ONE RULE — the box turns only when the selection is exactly one
 * element ({@link isSingleElementSelection}):
 *
 * - ONE element: the box IS that element, drawn turned with it, so its handles
 *   sit on its own edges and dragging one grows it along its own axis. This is
 *   the frame the single-element resize has always used.
 * - ANY MORE: the box is axis-aligned. MEASURED: two rectangles sharing a 30°
 *   rotation report a selection box of 963.62 × 650.11, the axis-aligned union
 *   of the two turned rectangles, where the union measured in their shared frame
 *   would be 986.32 × 300.00 (see `__tests__/selection/__goldens__/
 *   scopeTransforms.ts`). The same measurement showed a multi-element resize
 *   SHEARING rotated members, which is what stretching along axes they are not
 *   aligned with does.
 *
 * SO IT IS NOT `scope.orientation`. That field is the members' SHARED rotation,
 * which is exactly 30 in the case above — the value the measurement ruled out.
 * On the one branch where the two happen to agree, the lone element, the angle
 * is still taken from the MEMBER: `orientation` answers a different question
 * (it is the rotation snap's input) and a future rule for it must not quietly
 * decide which axes a resize runs along.
 *
 * ONLY THE TURN, NOT THE SHEAR. A lone element that already carries a shear is
 * drawn on its own parallelogram, and the chrome reads both of its angles; this
 * function publishes the rotation alone because it feeds `resizeScope`, whose
 * handle box is rotation-only. Growing a sheared element along its own sheared
 * axes is a behaviour nothing has measured, so it is not invented here.
 */
export function selectionBoxDeg(scopes: readonly Scope[]): number {
  if (!isSingleElementSelection(scopes)) return 0;
  return scopes[0]!.members[0]!.transform.rotation;
}
