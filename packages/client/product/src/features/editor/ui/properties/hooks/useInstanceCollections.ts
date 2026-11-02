import { useMemo, useSyncExternalStore } from 'react';
import {
  resolveInstanceCollectionSource,
  sceneTargetKey,
  type CollectionItem,
  type CollectionKey,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { useCollectionIntentIdentities } from './useCollectionIntentIdentities';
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
  readonly sourceNodesByTarget: ReadonlyMap<
    string,
    ResolvedSceneTarget['node']
  >;
  /** Stable handles allocated only when a semantic collection edit needs them. */
  readonly itemId: (targetKey: string, index: number) => string | undefined;
  readonly collapseId: (targetKey: string) => string;
} {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const activePageId = useCanvasPageStore((state) => state.activePageId);
  const pageId =
    activePageId ?? (graph ? findScenePage(doc, graph)?.id : undefined);
  const inherited = targets.some(
    ({ target, node }) =>
      target.kind === 'instance-layer' ||
      node.components.instance !== undefined,
  );
  const componentIndexRevision = useSyncExternalStore(
    (notify) =>
      inherited
        ? doc.componentRegistry.subscribeComponentIndex(notify)
        : () => {},
    () => (inherited ? doc.componentRegistry.getRevision() : 0),
  );
  const nodes = targets.map(({ node }) => node);

  const collections = useMemo(() => {
    const sources = new Map<string, ResolvedSceneTarget['node']>();
    const resolved = new Map<string, readonly CollectionItem<K>[]>();
    for (const target of targets) {
      const source =
        target.target.kind === 'instance-layer'
          ? target.node
          : graph && pageId
            ? resolveInstanceCollectionSource(
                {
                  pageId,
                  graph,
                  components: doc.componentRegistry,
                },
                target.node,
                key,
              )
            : undefined;
      const items = (
        source?.components[key] as
          | Record<K, readonly CollectionItem<K>[]>
          | undefined
      )?.[key];
      if (items !== undefined && source !== undefined) {
        const targetKey = sceneTargetKey(target.target);
        resolved.set(targetKey, items);
        sources.set(targetKey, source);
      }
    }
    return { items: resolved, sources };
    // The registry object is stable; its scalar revision represents source-page
    // node changes that can alter an inherited collection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [componentIndexRevision, doc, graph, key, pageId, targets]);

  const identities = useCollectionIntentIdentities(collections.items, targets);
  return {
    nodes,
    itemsByTarget: collections.items,
    sourceNodesByTarget: collections.sources,
    ...identities,
  };
}
