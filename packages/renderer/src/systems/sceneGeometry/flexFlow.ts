import { isCurrentFlexFlowChild } from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';

/** The reads the flow rule needs; without `getParentId`, a node's own parent link. */
export interface FlexFlowRead {
  getNode(id: string): BaseNode | undefined;
  getParentId?(id: string): string | null | undefined;
}

/**
 * The Flex container whose flow places `id`, or `null`: the engine's flow
 * rule (`isCurrentFlexFlowChild`), so a hidden, absolute or non-participating
 * child is placed by nobody, exactly as the solver sees it.
 */
export function flexFlowParent(read: FlexFlowRead, id: string): string | null {
  const node = read.getNode(id);
  if (node === undefined) return null;
  const parentId = read.getParentId ? read.getParentId(id) : node.parentId;
  if (parentId == null) return null;
  return read.getNode(parentId)?.components.children?.flexLayout &&
    isCurrentFlexFlowChild(node)
    ? parentId
    : null;
}

/**
 * Whether a Flex flow child's box is settled by its own content alone, given
 * the cross extent its parent hands it: the parent's cross size is fixed, so
 * no sibling and no content moves it, nothing wraps, nothing aligns to the
 * child's baseline, and the child does not share the main axis by Fill. A
 * landing takes that cross extent from the parent (`flexArrivalAllocation`);
 * its reveal re-lays the parent alone.
 */
export function flexAllocationIsKnown(
  parent: BaseNode,
  root: BaseNode,
): boolean {
  const flex = parent.components.children?.flexLayout;
  if (!flex) return false;
  const horizontal = flex.direction === 'horizontal';
  const transform = root.components.transform;
  const item = root.components.layoutChild?.sizing;
  return (
    !flex.wrap &&
    !(horizontal && flex.alignment.vertical === 'baseline') &&
    flex.sizing[horizontal ? 'vertical' : 'horizontal'] === 'fixed' &&
    (item?.[horizontal ? 'horizontal' : 'vertical'] ?? 'fixed') !== 'fill' &&
    transform.rotation % 360 === 0 &&
    !transform.skew
  );
}
