import { useMemo } from 'react';
import {
  resolveInstanceCollectionItems,
  sceneTargetKey,
  type CollectionItem,
  type CollectionKey,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { generateId } from '@repo/shared';

/**
 * Subscribe to selected nodes and to every active variant that can supply an
 * inherited appearance collection for them.
 */
export function useInstanceCollections<K extends CollectionKey>(
  targets: readonly ResolvedSceneTarget[],
  key: K,
): {
  readonly nodes: readonly ResolvedSceneTarget['node'][];
  /** The EFFECTIVE items each selected node displays — its own override when it
   *  has one, else the collection inherited from its active variant. */
  readonly itemsByTarget: ReadonlyMap<string, readonly CollectionItem<K>[]>;
  /** Stable intent identity for each rendered row. Missing persisted handles
   *  are allocated once for the current effective collection and materialized
   *  by the first semantic collection edit. */
  readonly itemIdsByTarget: ReadonlyMap<string, readonly string[]>;
} {
  const nodes = targets.map(({ node }) => node);
  const variantIds = useMemo(
    () => [
      ...new Set(
        targets.flatMap(({ target, node }) =>
          target.kind === 'node' && node.components.instance
            ? [node.components.instance.variantId]
            : [],
        ),
      ),
    ],
    [targets],
  );
  const variants = useSceneNodes(variantIds);

  const itemsByTarget = useMemo(() => {
    const variantsById = new Map(
      variants.map((variant) => [variant.id, variant]),
    );
    const lookup = { getNode: (id: string) => variantsById.get(id) };
    const resolved = new Map<string, readonly CollectionItem<K>[]>();
    for (const target of targets) {
      const items =
        target.target.kind === 'instance-layer'
          ? ((
              target.node.components[key] as
                | Record<K, readonly CollectionItem<K>[]>
                | undefined
            )?.[key] ?? undefined)
          : resolveInstanceCollectionItems(lookup, target.node, key);
      if (items !== undefined) {
        resolved.set(sceneTargetKey(target.target), items);
      }
    }
    return resolved;
  }, [key, targets, variants]);

  const itemIdsByTarget = useMemo(
    () =>
      new Map(
        [...itemsByTarget].map(([targetKey, items]) => [
          targetKey,
          items.map((item) => item.referenceId ?? generateId()),
        ]),
      ),
    [itemsByTarget],
  );

  return { nodes, itemsByTarget, itemIdsByTarget };
}
