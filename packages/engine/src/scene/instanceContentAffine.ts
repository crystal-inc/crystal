import { transformAffine, type Affine2D } from '../geometry';
import type { BaseNode } from '../nodes/types';

/**
 * Source-root content inside an instance. Source X/Y/rotation place the main
 * component on its canvas; the occurrence owns those fields independently.
 * Child transforms and the source box's shape (including skew/mirror) remain
 * content. Native instance painting implements the same boundary.
 */
export function instanceContentAffine(variant: BaseNode): Affine2D {
  return transformAffine({
    ...variant.components.transform,
    x: 0,
    y: 0,
    rotation: 0,
  });
}
