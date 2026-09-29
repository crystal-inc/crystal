import {
  getAutoFitPadding,
  hasComponent,
  isAutoFittingContainer,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import {
  boundsFromPoints,
  getRotatedCornersWorld,
  isFinitePoint,
  mapAffinePoint,
  transformAffine,
} from '@repo/engine/geometry';
import { hasMultipleVariants } from '@repo/engine/scene';

export interface AutoFitProjection {
  readonly transform: TransformComponent;
  readonly childOffset: { readonly x: number; readonly y: number };
}

/**
 * Project one auto-fitting container from the local boxes of its direct
 * children. This is the canonical rule shared by committed scene geometry and
 * live chrome: groups hug tightly, while a Component Set with 2+ variants uses
 * its configured inset.
 */
export function projectAutoFitContainer(
  node: BaseNode,
  children: readonly BaseNode[],
): AutoFitProjection | null {
  if (
    node.components.children?.flexLayout != null ||
    !isAutoFittingContainer(node) ||
    !hasComponent(node, 'children') ||
    children.length === 0
  ) {
    return null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const child of children) {
    const transform = child.components.transform;
    const corners = getRotatedCornersWorld(
      transform.x,
      transform.y,
      transform.width,
      transform.height,
      transform.rotation,
      transform.skew ?? 0,
    );
    if (!corners.every(isFinitePoint)) return null;
    const bounds = boundsFromPoints(corners);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  }
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return null;

  const padding =
    hasComponent(node, 'componentSet') &&
    !hasMultipleVariants(node.id, () => children)
      ? 0
      : getAutoFitPadding(node);
  const offsetX = minX - padding;
  const offsetY = minY - padding;
  const transform = node.components.transform;
  const width = maxX - minX + padding * 2;
  const height = maxY - minY + padding * 2;
  // Transform positions are centre-based. Map the new centre through the OLD
  // affine so resizing/rebasing the wrapper cannot move its children in world
  // space, including a rotated, skewed or mirrored wrapper.
  const centre = mapAffinePoint(transformAffine(transform), {
    x: offsetX + width / 2,
    y: offsetY + height / 2,
  });
  if (!isFinitePoint(centre)) return null;
  return {
    transform: {
      ...transform,
      x: centre.x - width / 2,
      y: centre.y - height / 2,
      width,
      height,
    },
    childOffset: { x: offsetX, y: offsetY },
  };
}
