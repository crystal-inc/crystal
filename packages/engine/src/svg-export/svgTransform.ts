import { transformAffine } from '../geometry/affine';
import type { TransformComponent } from '../nodes/types';
import { coef, fmt } from './format';

/**
 * A node's LOCAL transform (relative to its parent) as an SVG `transform`
 * attribute value, or `null` when it is the identity. Groups nest, so composing
 * local transforms down the hierarchy yields each node's world-relative
 * placement — the same composition `getWorldTransform` performs, so an exported
 * SVG and the engine agree on where a node sits however its ancestors are
 * turned or sheared.
 *
 * The value is `transformAffine`'s matrix, written out. That is the whole
 * implementation, and it is the point: this file used to describe the transform
 * a second time, in SVG's named operations, and the second description could not
 * express the model. It carried no shear at all, so a sheared node exported with
 * a `viewBox` measured for the parallelogram (`serialize.ts::unionBounds` maps
 * corners through the canonical converter) and a rectangle drawn upright inside
 * it.
 *
 * Closing that gap with `skewX()` would have been wrong in a quieter way. SVG's
 * `skewX(k)` sends the Y axis to `(tan k, 1)`; this model's is the UNIT
 * `(sin k, cos k)`. Same direction, `sec k` too long — the shape shears by the
 * right angle and the wrong amount, drawn with no error. The faithful named form
 * needs a compensating `scale(1, cos k)`, and needing that `cos` is the tell
 * that named operations are the wrong tool: they are an AUTHORING notation, and
 * what is being written here is a resolved transform. CSS Transforms Level 1
 * agrees and makes it normative for the CSS side — a computed transform list
 * serializes to exactly one `matrix()`.
 *
 * `transformAffine` already folds the centre-pivot translate pair into `tx`/`ty`,
 * so there is no rotation origin to state separately and no ordering argument
 * left to get wrong.
 *
 * The four basis cells go through {@link coef} rather than {@link fmt}: they are
 * dimensionless, so their error is multiplied by the box they act on, and
 * decimal-place rounding would put half a pixel of corner displacement on a
 * 1000-unit box. `tx`/`ty` are lengths and keep the document's `precision`.
 */
export function nodeTransformAttr(
  t: TransformComponent,
  precision = 3,
): string | null {
  const m = transformAffine(t);
  if (
    m.a === 1 &&
    m.b === 0 &&
    m.c === 0 &&
    m.d === 1 &&
    m.tx === 0 &&
    m.ty === 0
  ) {
    return null;
  }
  return `matrix(${coef(m.a)} ${coef(m.b)} ${coef(m.c)} ${coef(m.d)} ${fmt(m.tx, precision)} ${fmt(m.ty, precision)})`;
}
