import { useMemo, useSyncExternalStore } from 'react';
import {
  resolveInstanceCollectionItemsFromSource,
  sceneTargetKey,
  type CollectionItem,
  type CollectionKey,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import { useSceneGraph } from '@/features/editor/core/hooks';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useCanvasPageStore } from '@/features/editor/core/hooks/useCanvasState';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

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
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const activePageId = useCanvasPageStore((state) => state.activePageId);
  const pageId =
    activePageId ?? (graph ? findScenePage(doc, graph)?.id : undefined);
  const componentIndexRevision = useSyncExternalStore(
    (notify) => doc.componentRegistry.subscribeComponentIndex(notify),
    () => doc.componentRegistry.getRevision(),
  );
  const nodes = targets.map(({ node }) => node);

  const itemsByTarget = useMemo(() => {
    const resolved = new Map<string, readonly CollectionItem<K>[]>();
    for (const target of targets) {
      const items =
        target.target.kind === 'instance-layer'
          ? ((
              target.node.components[key] as
                | Record<K, readonly CollectionItem<K>[]>
                | undefined
            )?.[key] ?? undefined)
          : graph && pageId
            ? resolveInstanceCollectionItemsFromSource(
                {
                  pageId,
                  graph,
                  components: doc.componentRegistry,
                },
                target.node,
                key,
              )
            : undefined;
      if (items !== undefined) {
        resolved.set(sceneTargetKey(target.target), items);
      }
    }
    return resolved;
    // The registry object is stable; its scalar revision represents source-page
    // node changes that can alter an inherited collection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [componentIndexRevision, doc, graph, key, pageId, targets]);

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
