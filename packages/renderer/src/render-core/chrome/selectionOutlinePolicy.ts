/**
 * Dense selections retain the shared box and omit individual member outlines.
 * Share the policy with hover so a selected member cannot reappear there.
 */
export function selectionUsesAggregateOutline(memberCount: number): boolean {
  return memberCount > 2_000;
}
