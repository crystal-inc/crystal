import {
  isCurrentFlexFlowChild,
  resolveCurrentLayoutBox,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import { visitSceneHierarchy } from '@repo/engine/scene';

/**
 * Collect the Flex containers that can receive new sizes from these affected
 * layouts. A child moved without resizing carries its subtree with its world
 * transform, so ordinary frames and unchanged fixed allocations end the descent.
 */
export function collectFlexAllocationBranches(
  roots: Iterable<BaseNode>,
  childrenOf: (id: string) => readonly BaseNode[],
) {
  const branches = new Map<
    string,
    { container: BaseNode; children: readonly BaseNode[] }
  >();
  visitSceneHierarchy(roots, (container) => {
    if (branches.has(container.id)) return;
    const children = childrenOf(container.id);
    branches.set(container.id, { container, children });
    if (!container.components.appearance.visible) return;
    return children.filter((child) => {
      const { children: content, layoutChild, transform } = child.components;
      if (!content?.flexLayout || !isCurrentFlexFlowChild(child)) return false;
      const sizing = layoutChild?.sizing;
      if (sizing?.horizontal === 'fill' || sizing?.vertical === 'fill')
        return true;
      const bounds = layoutChild?.bounds;
      const minimum = resolveCurrentLayoutBox(child)?.hardMinimum;
      return (
        transform.width <
          Math.max(minimum?.width ?? 0, bounds?.horizontal.min ?? 0) ||
        transform.width > (bounds?.horizontal.max ?? Infinity) ||
        transform.height <
          Math.max(minimum?.height ?? 0, bounds?.vertical.min ?? 0) ||
        transform.height > (bounds?.vertical.max ?? Infinity)
      );
    });
  });
  return branches;
}
