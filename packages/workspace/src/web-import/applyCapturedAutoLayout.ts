import type { BaseNode } from '@repo/engine/nodes';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { capturedResponsiveLayout } from './capturedResponsiveLayout';
import type { ImportWarning } from '@repo/engine/import';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  inferSnapshotAutoLayout,
} from '@repo/engine/layout';
import { shouldCleanupNode } from '@repo/engine/operations';
import { capturedVerticalFlow } from './capturedVerticalFlow';
import { capturedLayoutGroups } from './capturedLayoutGroups';

/** Keep capture geometry authoritative; add only solver-verified layout semantics. */
export function applyCapturedAutoLayout(
  nodes: BaseNode[],
  frameIds: ReadonlySet<string>,
  warnings: ImportWarning[],
  sources: ReadonlyMap<string, WebImportLayerNode> = new Map(),
): void {
  const byParent = new Map<string, BaseNode[]>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  // Intrinsic layout is verified bottom-up. A container's own limits must be
  // present before its parent later assigns its item sizing.
  for (const node of nodes) {
    const flow = sources.get(node.id)?.flow;
    if (!flow) continue;
    node.components.layoutChild = {
      ...(node.components.layoutChild ?? DEFAULT_FLEX_ITEM_LAYOUT),
      bounds: {
        horizontal: {
          ...(flow.minWidth === undefined ? {} : { min: flow.minWidth }),
          ...(flow.maxWidth === undefined ? {} : { max: flow.maxWidth }),
        },
        vertical: {
          ...(flow.minHeight === undefined ? {} : { min: flow.minHeight }),
          ...(flow.maxHeight === undefined ? {} : { max: flow.maxHeight }),
        },
      },
    };
  }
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
  for (const group of capturedLayoutGroups(nodes, frameIds)) {
    // A new wrapper is a layer-path segment. Apply the same topology across
    // corresponding variants, or retain the existing layout for the group.
    const participation = new Map<string, string>();
    const compatible =
      !group.component ||
      group.frames.every((frame) =>
        (byParent.get(frame.id) ?? []).every((child) => {
          const layer = child.components.componentLayer?.id;
          if (!layer) return false;
          const role = !child.components.appearance.visible
            ? 'excluded-hidden'
            : child.components.layoutChild?.participation === 'absolute'
              ? 'absolute'
              : sources.get(child.id)?.flow?.participation;
          if (!role) return false;
          const previous = participation.get(layer);
          participation.set(layer, role);
          return previous === undefined || previous === role;
        }),
      );
    const candidates = compatible
      ? group.frames.map((frame) =>
          capturedVerticalFlow(
            frame,
            byParent.get(frame.id) ?? [],
            sources,
            group.component,
          ),
        )
      : [];
    const lowerGroup =
      candidates.length === group.frames.length && candidates.every(Boolean);
    for (const [index, frame] of group.frames.entries()) {
      const children = byParent.get(frame.id) ?? [];
      const vertical = lowerGroup ? candidates[index] : null;
      if (vertical) {
        Object.assign(frame, vertical.frame);
        const retain = (node: BaseNode) => {
          const original = byId.get(node.id);
          if (original) {
            Object.assign(original, node);
            return original;
          }
          byId.set(node.id, node);
          return node;
        };
        byParent.set(frame.id, vertical.children.map(retain));
        for (const child of vertical.nestedChildren)
          byParent.set(child.parentId!, [retain(child)]);
        reordered ||= vertical.nestedChildren.length > 0;
        continue;
      }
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
          const text = children.find((child) => child.id === id)?.components
            .text;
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
        proposal.childOrder.some(
          (id, position) => children[position]?.id !== id,
        )
      ) {
        byParent.set(frame.id, [...children].reverse());
        reordered = true;
      }
      for (const child of children)
        child.components.layoutChild = proposal.items.get(child.id);
    }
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
    nodes.splice(0, nodes.length, ...ordered);
  }
}
