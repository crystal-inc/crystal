/**
 * The selection-scope pipeline: split a selection into scopes once, build one
 * matrix per scope per frame, compose it onto the members.
 *
 * What a gesture layer holds is the `Scope` — an immutable snapshot taken when
 * the gesture starts — and what it calls is one matrix builder plus
 * `applyScopeTransform`. Everything else the module owns (the outline
 * derivation, the pivot, the oriented frame, the scale floor) is reached
 * THROUGH those calls, so it stays private: a caller that measured a scope
 * itself would be measuring it a second way, and the two answers would only
 * disagree on the turned and mirrored cases nobody checks by hand.
 *
 * Matrices, boxes, points and handles are geometry types — take them from
 * `@repo/engine/geometry`. This barrel forwards only what this module owns.
 */

export type { Scope, ScopeMember } from './types';
export { resolveScopes } from './resolveScopes';
export { applyScopeTransform } from './applyScopeTransform';
export { rotateScope } from './rotateScope';
export { resizeScope } from './resizeScope';
export { snapAnchorDelta } from './snapAnchorDelta';
