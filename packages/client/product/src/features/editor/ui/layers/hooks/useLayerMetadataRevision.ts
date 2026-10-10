import { useCallback, useSyncExternalStore } from 'react';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/** Layer rows consume names, types, appearance, component roles, and hierarchy.
 * Complete pages without instances can retain their projection across XY edits.
 * Instances, unknown index ownership, and rejected shadow projections preserve
 * full invalidation, including changes from foreign component definitions. */
export function useLayerMetadataRevision(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  pageId: string,
): string {
  const getSnapshot = useCallback(() => {
    const instances = doc.componentRegistry.getPageInstanceCount(pageId, graph);
    return instances === 0 && graph.hasCompleteShadowProjection()
      ? 'metadata:' + graph.getNonPositionVersion()
      : 'full:' +
          graph.getVersion() +
          ':' +
          doc.componentRegistry.getRevision();
  }, [doc, graph, pageId]);
  const subscribe = useCallback(
    (notify: () => void) => {
      const unsubscribeGraph = graph.subscribeAll(notify);
      const unsubscribeIndex =
        doc.componentRegistry.subscribeComponentIndex(notify);
      return () => {
        unsubscribeGraph();
        unsubscribeIndex();
      };
    },
    [doc, graph],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
