import type { Scope } from './types';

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
 * element:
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
 * It is not `scopes[i].members.length === 1` either: two turned elements in two
 * different frames are two one-member scopes, and the tool draws ONE
 * axis-aligned box over both of them.
 */
export function selectionBoxDeg(scopes: readonly Scope[]): number {
  if (scopes.length !== 1) return 0;
  const [only] = scopes[0]!.members;
  if (!only || scopes[0]!.members.length !== 1) return 0;
  return only.transform.rotation;
}
