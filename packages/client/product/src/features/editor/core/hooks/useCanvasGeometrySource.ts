import { useMemo } from 'react';
import { effectiveSceneGraph } from '@repo/renderer';
import { componentIndexChangeInstances, isComponentIndexChangeSource, type SceneGraphLike, type ComponentIndexReader } from '@repo/engine/scene';
import { useSceneStore } from '../stores/scene';
import { getCurrentLocalScene, subscribeCurrentLocalScene, subscribeEffectiveSceneNode } from '../engine/currentLocalScene';
import { useOptionalWorkspaceDoc } from '../workspace/WorkspaceDocContext';

export interface CanvasGeometrySource {
  getGraph(): SceneGraphLike | null;
  getEffectiveGraph(): SceneGraphLike | null;
  readonly components?: ComponentIndexReader;
  getPageId(): string;
  subscribeScene(listener: () => void): () => void;
  subscribeNode(nodeId: string, listener: () => void): () => void;
  subscribeComponents(nodeIds: readonly string[], listener: () => void): () => void;
}

/** Targeted scene reads for canvas overlays behind the editor's domain-hook boundary. */
export function useCanvasGeometrySource(): CanvasGeometrySource {
  const doc = useOptionalWorkspaceDoc();
  return useMemo(() => ({
    getGraph: () => useSceneStore.getState().graph,
    getEffectiveGraph: () => {
      const graph = useSceneStore.getState().graph;
      const local = getCurrentLocalScene();
      return graph && local?.isBasedOn(graph) ? effectiveSceneGraph(graph, local) : graph;
    },
    ...(doc ? { components: doc.componentIndex } : {}),
    getPageId: () => doc?.getPages().find((page) => page.sceneGraph === useSceneStore.getState().graph)?.id ?? '',
    subscribeScene(listener: () => void) {
      const releaseGraph = useSceneStore.subscribe((state, previous) => { if (state.graph !== previous.graph) listener(); });
      const releaseLocal = subscribeCurrentLocalScene(listener);
      return () => { releaseGraph(); releaseLocal(); };
    },
    subscribeNode: subscribeEffectiveSceneNode,
    subscribeComponents(nodeIds: readonly string[], listener: () => void) {
      const components = doc?.componentIndex;
      if (!components || !isComponentIndexChangeSource(components)) return () => {};
      return components.subscribeComponentIndex((change) => {
        if (componentIndexChangeInstances(components, change).some((address) =>
          nodeIds.includes(address.nodeId) && address.pageId === doc?.getPages().find((page) => page.sceneGraph === useSceneStore.getState().graph)?.id)) listener();
      });
    },
  }), [doc]);
}
