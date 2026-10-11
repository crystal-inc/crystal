import type { BaseNode } from '@repo/engine/nodes';
import type { ImportWarning } from '@repo/engine/import';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  inferSnapshotAutoLayout,
} from '@repo/engine/layout';
import { shouldCleanupNode } from '@repo/engine/operations';

/** Keep capture geometry authoritative; add only solver-verified layout semantics. */
export function applyCapturedAutoLayout(
  nodes: BaseNode[],
  frameIds: ReadonlySet<string>,
  warnings: ImportWarning[],
): void {
  const byParent = new Map<string, BaseNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const children = byParent.get(node.parentId) ?? [];
    children.push(node);
    byParent.set(node.parentId, children);
  }
  // Bulk insertion removes degenerate leaves. They cannot reserve a flex gap
  // before disappearing; zero-size containers with children are deliberately kept.
  for (const node of nodes) {
    if (shouldCleanupNode(node) && !byParent.has(node.id)) {
      node.components.layoutChild = {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        participation: 'absolute',
      };
    }
  }
  let reordered = false;
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const frame = nodes[index]!;
    if (!frameIds.has(frame.id)) continue;
    const children = byParent.get(frame.id) ?? [];
    const proposal = inferSnapshotAutoLayout(frame, children);
    if (!proposal) {
      warnings.push({
        nodeId: frame.id,
        feature: 'Web import',
        reason: `Auto-layout could not preserve the captured geometry for "${frame.name}"; kept the measured layout`,
      });
      continue;
    }
    frame.components.children!.flexLayout = proposal.layout;
    if (
      proposal.childOrder.some((id, position) => children[position]?.id !== id)
    ) {
      byParent.set(frame.id, [...children].reverse());
      reordered = true;
    }
    for (const child of children)
      child.components.layoutChild = proposal.items.get(child.id);
  }
  if (reordered) {
    // The import array is the persisted child index. Rebuild parents-first
    // traversal with each proposed order; inverse stacking keeps every paint
    // in its original position, including absolute and hidden children.
    const stack = nodes.filter((node) => node.parentId === null).reverse();
    const ordered: BaseNode[] = [];
    while (stack.length) {
      const node = stack.pop()!;
      ordered.push(node);
      const children = byParent.get(node.id) ?? [];
      for (let index = children.length - 1; index >= 0; index -= 1)
        stack.push(children[index]!);
    }
    for (let index = 0; index < ordered.length; index += 1)
      nodes[index] = ordered[index]!;
  }
}
