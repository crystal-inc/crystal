import type { SceneGraph } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { deriveVariantAxes } from '@repo/engine/scene';

function graphChildren(graph: SceneGraphLike, parentId: string): BaseNode[] {
  return graph.getChildIds(parentId)
    .map((id) => graph.getNode(id))
    .filter((n): n is BaseNode => !!n);
}

/**
 * Recompute a ComponentSet's VARIANT-axis definitions from its variant child
 * names and write them onto the set's `componentPropertyDefs`. Keeps the derived
 * axes as the persisted, plugin-visible cache while the variant NAMES stay the
 * source of truth. Non-variant defs (boolean / text / instanceSwap, added by
 * later CP tasks) are preserved, with variant axes kept first for display.
 *
 * Opaque sets (=-free variant names → no derivable axes) drop the component
 * entirely, so imported / hand-named sets never carry an empty carrier.
 *
 * A pure graph mutation — call it INSIDE an atomic (both current callers,
 * `addVariant` and the variant-rename op, already wrap their work in
 * `doc.atomic`).
 */
export function syncVariantDefs(graph: SceneGraph, setId: string): void {
  const setNode = graph.getNode(setId);
  if (!setNode || !hasComponent(setNode, 'componentSet')) return;

  const defaultVariantId = setNode.components.componentSet.defaultVariantId;
  const variantAxes = deriveVariantAxes(setId, (id) => graphChildren(graph, id), defaultVariantId);

  const existing = hasComponent(setNode, 'componentPropertyDefs')
    ? setNode.components.componentPropertyDefs.definitions
    : [];
  const nonVariant = existing.filter((d) => d.type !== 'variant');
  const next = [...variantAxes, ...nonVariant];

  if (next.length === 0) {
    if (hasComponent(setNode, 'componentPropertyDefs')) {
      graph.removeComponent(setId, 'componentPropertyDefs');
    }
    return;
  }
  graph.updateComponent(setId, 'componentPropertyDefs', { definitions: next });
}
