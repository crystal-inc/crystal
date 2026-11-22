import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { LayerTreeProjector } from '../layerTreeProjection';

/**
 * The page's incremental Layers projector and its revision. Rows consume names,
 * types, appearance, component roles and hierarchy: position-only batches keep
 * the revision, other batches and component-source changes invalidate exactly
 * the nodes (and instances) they reach.
 */
export function useLayerTreeProjector(
  doc: WorkspaceDoc,
  graph: SceneGraph,
  pageId: string,
): { readonly projector: LayerTreeProjector; readonly revision: number } {
  const projector = useMemo(
    () => new LayerTreeProjector(pageId, graph, doc.componentRegistry),
    [doc, graph, pageId],
  );
  const subscribe = useCallback(
    (notify: () => void) => projector.connect(doc.componentRegistry, notify),
    [doc, projector],
  );
  const revision = useSyncExternalStore(
    subscribe,
    projector.getRevision,
    projector.getRevision,
  );
  return { projector, revision };
}
