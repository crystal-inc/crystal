import type { BaseNode } from '@repo/engine/nodes';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { capturedResponsiveLayout } from './capturedResponsiveLayout';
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
  sources: ReadonlyMap<string, WebImportLayerNode> = new Map(),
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
  const responsive = [...sources.values()].some(
    (source) => source.flow || source.layout,
  );
  let reordered = false;
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const frame = nodes[index]!;
    if (!frameIds.has(frame.id)) continue;
    const children = byParent.get(frame.id) ?? [];
    const responsiveProposal = responsive
      ? capturedResponsiveLayout(frame, children, sources)
      : null;
    const proposal =
      responsiveProposal ?? inferSnapshotAutoLayout(frame, children);
    if (!proposal) {
      warnings.push({
        nodeId: frame.id,
        feature: 'Web import',
        reason: `Auto-layout could not preserve the captured geometry for "${frame.name}"; kept the measured layout`,
      });
      continue;
    }
    if (responsiveProposal?.sourceFallback)
      warnings.push({
        nodeId: frame.id,
        feature: 'Web import',
        reason: `CSS layout rules for "${frame.name}" exceed the native layout contract; preserved the measured geometry with inferred responsive rules`,
      });
    frame.components.children!.flexLayout = proposal.layout;
    if (responsiveProposal) {
      for (const [id, autoResize] of responsiveProposal.textResize) {
        const text = children.find((child) => child.id === id)?.components.text;
        if (text) text.autoResize = autoResize;
      }
    }
    if (
      sources.get(frame.id)?.layout?.display === 'grid' &&
      sources.get(frame.id)?.layout?.gridBasis === undefined
    )
      warnings.push({
        nodeId: frame.id,
        feature: 'Web import',
        reason: `Grid track rules for "${frame.name}" are not expressible as equal wrapped tracks; inferred responsive layout from the captured boxes`,
      });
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
