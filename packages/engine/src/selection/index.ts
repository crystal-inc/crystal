/**
 * The selection-scope pipeline: split a selection into scopes once, build one
 * matrix per scope per frame, compose it onto the members.
 *
 * What a gesture layer holds is the `Scope` — an immutable snapshot taken when
 * the gesture starts — and what it says is one matrix per scope. Pairing the two
 * gives a `ScopePlacement`, and `applySelectionTransform` turns a selection's
 * worth of them into the patch map the commit writes. Everything else the module
 * owns (the outline derivation, the selection box, the handle box, the scale floor) is
 * reached THROUGH those calls, so it stays private: a caller that measured a
 * scope itself would be measuring it a second way, and the two answers would
 * only disagree on the turned and mirrored cases nobody checks by hand.
 *
 * `applyScopeTransform` stays exported alongside the plural form: the
 * single-scope composition is the primitive, and the selection-wide function is
 * built on it.
 *
 * `isSingleElementSelection` is the one exception, and deliberately: it answers
 * a question about the WHOLE selection, which no single scope can. The predicate
 * is public because chrome asks it of LIVE transforms while the gesture snapshot
 * asks it at pointerdown — one rule, two instants.
 *
 * Matrices, boxes, points and handles are geometry types — take them from
 * `@repo/engine/geometry`. This barrel forwards only what this module owns.
 */

export type {
  CarriedMember,
  Scope,
  ScopeMember,
  ScopePlacement,
  ScopeSelectionBox,
} from './types';
export { resolveScopes, groupSelectionByParent } from './resolveScopes';
export { carrySubtrees } from './carrySubtrees';
export { applyScopeTransform } from './applyScopeTransform';
export { applySelectionTransform } from './applySelectionTransform';
export { rotateScope } from './rotateScope';
export { resizeScope } from './resizeScope';
export { uniformResizeFactor } from './uniformResizeFactor';
export { isSingleElementSelection } from './isSingleElementSelection';
export { snapAnchorDelta } from './snapAnchorDelta';
export { snapResizeCorrection } from './snapResizeCorrection';
export {
  SELECTION_ORIENTATION_EPSILON_DEG,
  SELECTION_ROTATION_SNAP_DEGREES,
} from './measured';
