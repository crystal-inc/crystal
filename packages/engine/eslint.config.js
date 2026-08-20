import { config as base } from '@repo/eslint-config/base';
import { canonicalTransformGuard } from '@repo/eslint-config/transform-guard';

/**
 * Files where NO function may do angle math — the rule that catches a private
 * converter someone adds under a name nobody thought to list.
 *
 * Each handles node transforms and has no other reason to touch an angle: the
 * world-transform composition, the bounds-and-corners surfaces, the flip
 * algebra, both halves of the SVG export (`serialize.ts` is where a private
 * converter grew once already; `svgTransform.ts` is where the transform
 * attribute is now `transformAffine`'s matrix verbatim), and the whole selection
 * module — 500 lines of matrix algebra that compose `transformAffine`'s output
 * and never build a matrix from an angle, which is also where the next gesture
 * will be written.
 *
 * Absent, and each for a reason worth stating, because "it does trigonometry"
 * and "it builds a node's basis" are not the same claim:
 *
 *   - `geometry/affine.ts` IS the converter;
 *   - `radialShape.ts`, `linearSegment.ts` and `pathEditGeometry.ts` place
 *     points on a circle or an arc, and `cornerKernel.ts` lays an ARC into the
 *     angle two edges meet at — none of them builds a node's basis;
 *   - `svg-export/emitPaint.ts` reconstructs a GRADIENT axis from a paint's
 *     stored angle, which is why this list names the two export files rather
 *     than globbing the folder.
 *
 * ADD to this list as a file becomes trig-free. It may grow; it must never
 * shrink — a file leaving it means the migration regressed.
 */
const TRANSFORM_GUARDED_FILES = [
  'src/geometry/transform.ts',
  'src/geometry/worldTransform.ts',
  'src/geometry/bounds.ts',
  'src/geometry/flip.ts',
  'src/selection/**/*.ts',
  'src/svg-export/serialize.ts',
  'src/svg-export/svgTransform.ts',
];

export default [...base, canonicalTransformGuard(TRANSFORM_GUARDED_FILES)];
