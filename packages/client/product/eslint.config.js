import { config as base } from '@repo/eslint-config/react-internal';
import { canonicalPrototypeChainGuard } from '@repo/eslint-config/prototype-chain-guard';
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

/**
 * The product's share of the repo-wide prototype-chain rule.
 *
 * One feature, and it is the one `@repo/canvas-sync`'s README calls "the one
 * place this package's plain objects meet a real document". Everything the sync
 * adapter reads is keyed by a word the far side chose — an axis NAME a designer
 * typed in Figma, a component-property NAME, a property type carried beside a
 * value — and everything it writes lands in a collaborative Yjs document that
 * synchronizes to every other person who can open it. A key off
 * `Object.prototype` here is not a crash; it is a value that silently vanishes
 * on its way across, or a native `Function` committed into the document.
 *
 * NOT the rest of `src/`, and the number is worth recording rather than
 * implying: widening this list to `src/**` reports 30 further sites, none of
 * them in this feature. Most are ordinary UI and importer accumulators keyed by
 * their own literals, and sweeping them is a different piece of work from
 * closing a wire boundary. Two clusters in that remainder are genuinely worth a
 * ticket rather than a shrug — `features/figma-import` (6 sites; a `.fig` file
 * is bytes somebody else wrote) and `features/variables` (8 sites; token paths
 * come out of imported DTCG JSON) — and they are named here so the next person
 * finds them from the config rather than by rediscovering them.
 *
 * ADD to this list as a feature is swept. It may grow; it must never shrink — a
 * file leaving it means the migration regressed.
 */
const PROTOTYPE_GUARDED_FILES = ['src/features/canvas-sync/**/*.ts'];

/**
 * Both guards, and neither can switch the other off.
 *
 * They used to share core's `no-restricted-syntax`, which flat config REPLACES
 * rather than merges — so composing the second one here would have silently
 * disabled the first for any file both matched. Each now restricts syntax under
 * its own rule id (`canonical-transform/restricted-syntax`,
 * `prototype-chain/restricted-syntax`), which is a property of the guards
 * rather than of this file's ordering. `__tests__/eslint/guardComposition.test.ts`
 * lints one file under this very config and expects a report from each.
 */
export default [
  ...base,
  canonicalTransformGuard(TRANSFORM_GUARDED_FILES),
  canonicalPrototypeChainGuard(PROTOTYPE_GUARDED_FILES),
];
