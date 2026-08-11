import { config as base } from '@repo/eslint-config/base';
import { canonicalTransformGuard } from '@repo/eslint-config/transform-guard';

/**
 * The renderer's share of the repo-wide canonical-transform rule.
 *
 * Four of these files used to carry their own rotation matrix, each re-deriving
 * `getRotatedCornersWorld` from `Math.cos`/`Math.sin` and each blind to shear —
 * chrome drawn as a rectangle around a parallelogram, handles hit-testing off
 * the drawn shape, a radius handle the drag and the draw disagreed about. They
 * all route through `transformAffine` now, and this is what keeps a fifth from
 * appearing under a name nobody thought to list.
 *
 * The chrome collectors are here too. They hold a world box and hand its angles
 * to the wire, so they are exactly where a "just rotate it here" would look
 * reasonable; `degToRad` (in `encodeChrome.ts`, deliberately NOT guarded) is a
 * unit conversion for a matrix the Rust pass builds, not a matrix.
 *
 * Absent on purpose: the gesture files that measure a CURSOR angle
 * (`TransformInteraction`, `rotateSelectionScopes`) and `PenCreationHandler`,
 * which snaps a bezier handle to an octant. Those are angles of an input, not of
 * a node's basis.
 *
 * ADD to this list as a file becomes trig-free. It may grow; it must never
 * shrink — a file leaving it means the migration regressed.
 */
const TRANSFORM_GUARDED_FILES = [
  'src/core/effectiveTransform.ts',
  'src/accessibility/contextualControls.ts',
  'src/interactions/gestures/CornerRadiusInteraction.ts',
  'src/interactions/helpers/chromeHitTest.ts',
  'src/interactions/helpers/selectionHitGeometry.ts',
  'src/render-core/chrome/collectContainerLabelsChrome.ts',
  'src/render-core/chrome/collectCornerHandlesChrome.ts',
  'src/render-core/chrome/collectHoverChrome.ts',
  'src/render-core/chrome/collectSelectionChrome.ts',
  'src/rendering/helpers/containerLabelLayout.ts',
  'src/rendering/helpers/selectionGeometry.ts',
  'src/rendering/helpers/selectionScopeBoxes.ts',
];

export default [...base, canonicalTransformGuard(TRANSFORM_GUARDED_FILES)];
