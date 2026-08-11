import { useMemo } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import {
  resolveInstanceCollectionItems,
  type CollectionItem,
  type CollectionKey,
} from '@repo/engine/scene';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { generateId } from '@repo/shared';

/**
 * Subscribe to selected nodes and to every active variant that can supply an
 * inherited appearance collection for them.
 */
export function useInstanceCollections<K extends CollectionKey>(
  ids: readonly string[],
  key: K,
): {
  readonly nodes: readonly BaseNode[];
  /** The EFFECTIVE items each selected node displays — its own override when it
   *  has one, else the collection inherited from its active variant. */
  readonly itemsById: ReadonlyMap<string, readonly CollectionItem<K>[]>;
  /** Stable intent identity for each rendered row. Missing persisted handles
   *  are allocated once for the current effective collection and materialized
   *  by the first semantic collection edit. */
  readonly itemIdsById: ReadonlyMap<string, readonly string[]>;
} {
  const nodes = useSceneNodes(ids);
  const variantIds = useMemo(
    () => [
      ...new Set(
        nodes.flatMap((node) =>
          node.components.instance ? [node.components.instance.variantId] : [],
        ),
      ),
    ],
    [nodes],
  );
  const variants = useSceneNodes(variantIds);

  const itemsById = useMemo(() => {
    const variantsById = new Map(
      variants.map((variant) => [variant.id, variant]),
    );
    const lookup = { getNode: (id: string) => variantsById.get(id) };
    const resolved = new Map<string, readonly CollectionItem<K>[]>();
    for (const node of nodes) {
      const items = resolveInstanceCollectionItems(lookup, node, key);
      if (items !== undefined) resolved.set(node.id, items);
    }
    return resolved;
  }, [key, nodes, variants]);

  const itemIdsById = useMemo(
    () =>
      new Map(
        [...itemsById].map(([nodeId, items]) => [
          nodeId,
          items.map((item) => item.referenceId ?? generateId()),
        ]),
      ),
    [itemsById],
  );

  return { nodes, itemsById, itemIdsById };
}
