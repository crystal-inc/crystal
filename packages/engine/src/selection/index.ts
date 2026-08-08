/**
 * The selection-scope pipeline: split a selection into scopes once, build one
 * matrix per scope per frame, compose it onto the members.
 *
 * What a gesture layer holds is the `Scope` — an immutable snapshot taken when
 * the gesture starts — and what it calls is one matrix builder plus
 * `applyScopeTransform`. Everything else the module owns (the outline
 * derivation, the pivot, the handle box, the scale floor) is reached THROUGH
 * those calls, so it stays private: a caller that measured a scope itself would
 * be measuring it a second way, and the two answers would only disagree on the
 * turned and mirrored cases nobody checks by hand.
 *
 * `selectionBoxDeg` and its predicate `isSingleElementSelection` are the one
 * exception, and deliberately: they answer a question about the WHOLE selection,
 * which no single scope can, and the answer is then handed to every scope's
 * matrix so they all measure their box the same way. The predicate is public
 * because the chrome has to ask it of the LIVE transforms while the gesture asks
 * it of the start snapshot — one rule, two instants.
 *
 * Matrices, boxes, points and handles are geometry types — take them from
 * `@repo/engine/geometry`. This barrel forwards only what this module owns.
 */

export type { CarriedMember, Scope, ScopeMember } from './types';
export { resolveScopes } from './resolveScopes';
export { carrySubtrees } from './carrySubtrees';
export { applyScopeTransform } from './applyScopeTransform';
export { rotateScope } from './rotateScope';
export { resizeScope } from './resizeScope';
export { selectionBoxDeg, isSingleElementSelection } from './selectionBoxDeg';
export { snapAnchorDelta } from './snapAnchorDelta';
export { snapResizeCorrection, type ScopePlacement } from './snapResizeCorrection';
