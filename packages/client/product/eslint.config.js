import { config as base } from '@repo/eslint-config/react-internal';
import { canonicalTransformGuard } from '@repo/eslint-config/transform-guard';

/**
 * The product's share of the repo-wide canonical-transform rule.
 *
 * One file, and it is the one that answered the same question the opposite way
 * from the engine for the whole of this branch: the accessibility mirror
 * described a node's transform a second time, in CSS's named operations, with
 * its own `Math.cos` compensating for `skewX`'s non-unit Y axis — the exact
 * encoding `svg-export/svgTransform.ts` argues against and this rule bans. It
 * emits `transformAffine`'s matrix now, and the mirror is the geometry an E2E
 * run measures, so a second description drifting is a suite certifying a
 * falsehood.
 *
 * NOT here, and worth stating because it looks like an omission:
 * `features/text-editor/selectionDecoration.ts` hand-rolls the inverse of a
 * node's world rotation and is blind to shear. It is deliberately in lockstep
 * with `TextEditorOverlay.tsx`, which positions the editable with
 * `scale() rotate()` and is equally shear-blind, and it inverts that overlay's
 * placement to turn a screen point into a text offset. Migrating one without the
 * other would put the caret hit-test off the box the user is typing in. The pair
 * moves together or not at all, and that is a text-editing change, not this one.
 *
 * ADD to this list as a file becomes trig-free. It may grow; it must never
 * shrink — a file leaving it means the migration regressed.
 */
const TRANSFORM_GUARDED_FILES = [
  'src/features/editor/core/accessibility/SpatialMirrorDom.ts',
];

export default [...base, canonicalTransformGuard(TRANSFORM_GUARDED_FILES)];
