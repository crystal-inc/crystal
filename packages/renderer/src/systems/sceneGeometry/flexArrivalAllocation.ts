import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import type { GeometryReadView } from './types';

/**
 * The cross extent a Flex parent allocates to a Fill child, solved as the
 * ordinary projection solves the parent, or `null` when the child does not
 * fill its parent's cross axis. A landing settles its subtree within that
 * extent off-screen, so revealing it re-lays the parent and nothing under the
 * child. The cross axis reads no sibling's main-axis size, so the child's own
 * unsettled box cannot move the answer.
 */
export function flexArrivalAllocation(
  read: GeometryReadView,
  childId: string,
): { readonly width: number } | { readonly height: number } | null {
  const child = read.getNode(childId);
  const parentId = read.getParentId(childId);
  const parent = parentId ? read.getNode(parentId) : undefined;
  const flex = parent?.components.children?.flexLayout;
  if (!child || !parent || !flex) return null;
  const cross = flex.direction === 'horizontal' ? 'vertical' : 'horizontal';
  if (child.components.layoutChild?.sizing[cross] !== 'fill') return null;
  const children: BaseNode[] = [];
  for (const id of read.getChildIds(parent.id)) {
    const node = read.getNode(id);
    if (node) children.push(node);
  }
  const grandparentId = read.getParentId(parent.id);
  const authored = createRuntimeFlexState(
    parent,
    children,
    { surface: 'native-scene', revision: 'crystal-flex-1' },
    true,
    new Map(),
    grandparentId
      ? (read.getNode(grandparentId)?.components.children?.flexLayout ?? null)
      : null,
  );
  if (!authored) return null;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length > 0 || canonical.truncatedDiagnosticCount > 0)
    return null;
  const box = resolveFlexLayout(canonical.state).items.get(childId);
  if (!box) return null;
  return cross === 'horizontal' ? { width: box.width } : { height: box.height };
}
