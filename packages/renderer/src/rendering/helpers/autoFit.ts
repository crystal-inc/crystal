import {
  getAutoFitPadding,
  hasComponent,
  isAutoFittingContainer,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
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
    minX = Math.min(minX, transform.x);
    minY = Math.min(minY, transform.y);
    maxX = Math.max(maxX, transform.x + transform.width);
    maxY = Math.max(maxY, transform.y + transform.height);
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
  return {
    transform: {
      ...transform,
      x: transform.x + offsetX,
      y: transform.y + offsetY,
      width: maxX - minX + padding * 2,
      height: maxY - minY + padding * 2,
    },
    childOffset: { x: offsetX, y: offsetY },
  };
}
