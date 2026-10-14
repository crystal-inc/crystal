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

/** Only absorb rounding from the bounds/centre arithmetic, in this fit's units. */
function sameFitValue(
  left: number,
  right: number,
  extentScale: number,
): boolean {
  return (
    Math.abs(left - right) <=
    Number.EPSILON * 4 * Math.max(extentScale, Math.abs(left), Math.abs(right))
  );
}

export interface AutoFitProjection {
  readonly transform: TransformComponent;
  readonly childOffset: { readonly x: number; readonly y: number };
}

/**
 * Project one auto-fitting container from the local boxes of its direct
 * children. This is the canonical rule shared by committed scene geometry and
 * live chrome: groups hug tightly, while a Component Set with 2+ variants uses
 * its configured inset.
 * A valid unchanged fit retains the original box and zero child offsets.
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
  const fitted = {
    ...transform,
    x: centre.x - width / 2,
    y: centre.y - height / 2,
    width,
    height,
  };
  const extentScale = Math.max(
    1,
    Math.abs(width),
    Math.abs(height),
    Math.abs(transform.width),
    Math.abs(transform.height),
  );
  // Recomputing an exact fractional wrapper can differ by a few ulps. Publishing
  // that no-op would send the complete box through normal pixel-snapped writes,
  // changing its placement. Both the wrapper and every child offset must agree.
  if (
    sameFitValue(offsetX, 0, extentScale) &&
    sameFitValue(offsetY, 0, extentScale) &&
    sameFitValue(fitted.x, transform.x, extentScale) &&
    sameFitValue(fitted.y, transform.y, extentScale) &&
    sameFitValue(width, transform.width, extentScale) &&
    sameFitValue(height, transform.height, extentScale)
  ) {
    return { transform, childOffset: { x: 0, y: 0 } };
  }
  return {
    transform: fitted,
    childOffset: { x: offsetX, y: offsetY },
  };
}
