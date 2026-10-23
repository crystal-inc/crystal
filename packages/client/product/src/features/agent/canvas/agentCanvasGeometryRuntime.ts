import { instanceEffectiveHitBox } from '@repo/renderer/selection';
import { createCacheScope } from '@repo/shared';
import type { CanvasGeometrySource } from '@/features/editor/core/hooks/useCanvasGeometrySource';
import { projectAgentCanvasWorldCorners, readAgentCanvasWorldGeometry, type AgentCanvasWorldGeometry } from './agentCanvasGeometry';

export type AgentRemovedGeometry = readonly { readonly nodeId: string; readonly points: AgentCanvasWorldGeometry['points'] }[];
const EMPTY: readonly AgentCanvasWorldGeometry[] = [];
const WORLD_VIEWPORT = { x: 0, y: 0, scale: 1 };

/**
 * One target group's world-geometry owner. Removal anchors are a derived cache:
 * bounded by the requested ids, invalidated by target/input/graph replacement,
 * and disposed with the last subscriber. Snapshots never expose the mutable cache.
 */
export function createAgentCanvasGeometryRuntime(input: {
  source: CanvasGeometrySource;
  nodeIds: readonly string[];
  retainMissing?: boolean;
  removedGeometry?: AgentRemovedGeometry;
}) {
  const ids = [...new Set(input.nodeIds)];
  const listeners = new Set<() => void>();
  const subscriptions = new Map<string, () => void>();
  let scope: ReturnType<typeof createCacheScope> | null = null;
  let retained: Map<string, AgentCanvasWorldGeometry> | null = null;
  let graph = input.source.getGraph();
  const initialGraph = graph;
  let serverFactsValid = true;
  let releaseScene: (() => void) | undefined;
  let releaseComponents: (() => void) | undefined;
  const read = () => {
    const view = input.source.getEffectiveGraph();
    return view ? readAgentCanvasWorldGeometry(view, ids, input.source.components
      ? instanceEffectiveHitBox({ graph: view, components: input.source.components, pageId: input.source.getPageId() }) : undefined) : EMPTY;
  };
  let snapshot = read();

  const refresh = () => {
    const nextGraph = input.source.getGraph();
    if (nextGraph !== graph) {
      graph = nextGraph;
      retained?.clear();
      for (const release of subscriptions.values()) release();
      subscriptions.clear();
      // Server corners belong to the first graph that received this input. Returning
      // to it does not reinstate an anchor invalidated by a page/scene replacement.
      serverFactsValid = false;
    }
    const view = input.source.getEffectiveGraph();
    const dependencies = new Set<string>();
    for (const nodeId of ids) {
      let id: string | null = nodeId;
      while (id !== null && !dependencies.has(id)) {
        dependencies.add(id);
        id = view?.getNode(id)?.parentId ?? null;
      }
    }
    for (const [id, release] of subscriptions) if (!dependencies.has(id)) { release(); subscriptions.delete(id); }
    for (const id of dependencies) if (!subscriptions.has(id)) subscriptions.set(id, input.source.subscribeNode(id, refresh));
    const live = read();
    if (retained) {
      for (const id of ids) if (graph?.getNode(id) || view?.getNode(id)) retained.delete(id);
      for (const geometry of live) retained.set(geometry.nodeId, geometry);
      snapshot = ids.flatMap((id) => { const geometry = retained!.get(id); return geometry ? [geometry] : []; });
    } else snapshot = live;
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      if (!releaseScene) {
        if (input.retainMissing) {
          scope = createCacheScope();
          retained = scope.map<string, AgentCanvasWorldGeometry>();
          const view = input.source.getEffectiveGraph();
          if (serverFactsValid && graph === initialGraph) for (const geometry of input.removedGeometry ?? []) {
            if (ids.includes(geometry.nodeId) && !view?.getNode(geometry.nodeId) && projectAgentCanvasWorldCorners(geometry.nodeId, geometry.points, WORLD_VIEWPORT)) retained.set(geometry.nodeId, geometry);
          }
        }
        releaseScene = input.source.subscribeScene(refresh);
        releaseComponents = input.source.subscribeComponents(ids, refresh);
        refresh(); // Close the read-to-subscribe window, publishing a complete immutable snapshot.
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size !== 0) return;
        releaseScene?.(); releaseScene = undefined;
        releaseComponents?.(); releaseComponents = undefined;
        for (const release of subscriptions.values()) release();
        subscriptions.clear();
        scope?.dispose(); scope = null;
        retained = null;
        snapshot = EMPTY;
      };
    },
  };
}
