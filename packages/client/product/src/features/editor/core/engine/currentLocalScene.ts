/**
 * View-scoped registry for the canvas engine's LocalScene. Its exact document/view
 * PresenceProvider owns the entry; property and token previews use the same
 * overlay that the renderer projects. Engine bootstrap publishes it and clears
 * it on teardown. An unmounted view returns null, making edits inert during the
 * initialization window instead of redirecting them to another canvas.
 */

import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type {
  LocalScene,
  SceneGraph,
  SceneGraphBatchInfo,
} from '@repo/engine/scene';
import type { PresenceProvider } from '@repo/renderer';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getCurrentPresence } from './presenceProvider';

interface ViewScene {
  current: LocalScene | null;
  generation: number;
  readonly listeners: Set<() => void>;
}
// Registry is owned by the exact document/view provider and releases with it.
const views = new WeakMap<PresenceProvider, ViewScene>();
function viewScene(presence: PresenceProvider): ViewScene {
  let view = views.get(presence);
  if (!view) {
    view = { current: null, generation: 0, listeners: new Set() };
    views.set(presence, view);
  }
  return view;
}

export function getCurrentLocalScene(
  presence: PresenceProvider = getCurrentPresence(),
): LocalScene | null {
  return views.get(presence)?.current ?? null;
}

export function setCurrentLocalScene(
  localScene: LocalScene | null,
  presence: PresenceProvider = getCurrentPresence(),
): void {
  const view = viewScene(presence);
  view.generation++;
  if (view.current === localScene) return;
  view.current = localScene;
  for (const listener of [...view.listeners]) listener();
}

export function subscribeCurrentLocalScene(
  listener: () => void,
  presence: PresenceProvider = getCurrentPresence(),
): () => void {
  const view = viewScene(presence);
  view.listeners.add(listener);
  return () => view.listeners.delete(listener);
}

/** Read a node from the renderer's single effective scene projection. */
export function getCurrentEffectiveNode(nodeId: NodeId): BaseNode | undefined {
  return getCurrentLocalScene()?.getEffectiveNode(nodeId);
}

/**
 * Subscribe to effective changes for one node across engine rebinds. This is
 * the canonical invalidation seam for DOM overlays that consume LocalScene;
 * callers do not combine graph and overlay subscriptions independently.
 */
export interface EffectiveSceneNodeSource {
  getLocalScene(): LocalScene | null;
  getGraph():
    | (Pick<SceneGraph, 'getNode' | 'subscribeNodes'> & {
        subscribeAll(
          listener: (
            dirtyIds: ReadonlySet<NodeId>,
            batch?: SceneGraphBatchInfo,
          ) => void,
        ): () => void;
      })
    | null;
  subscribeLocalScene(listener: () => void): () => void;
  subscribeGraph(listener: () => void): () => void;
}

/** Explicit views share the effective projection without publishing over Main. */
export function getEffectiveSceneNodeFrom(
  source: EffectiveSceneNodeSource,
  nodeId: NodeId,
): BaseNode | undefined {
  return (
    source.getLocalScene()?.getEffectiveNode(nodeId) ??
    source.getGraph()?.getNode(nodeId)
  );
}

export type EffectiveSceneChangeListener = (
  dirtyIds: Iterable<NodeId> | null,
  origin: 'canonical' | 'local' | 'rebind',
  batch?: SceneGraphBatchInfo,
) => void;

/** Observe affected IDs, including later additions; null signals a source rebind. */
export function subscribeEffectiveSceneChangesFrom(
  source: EffectiveSceneNodeSource,
  listener: EffectiveSceneChangeListener,
): () => void {
  return observeEffectiveSceneFrom(source, null, listener);
}

/** One invalidation mechanism reconnects both contributing sources on owner rebind. */
export function subscribeEffectiveSceneNodesFrom(
  source: EffectiveSceneNodeSource,
  nodeIds: Iterable<NodeId>,
  listener: () => void,
): () => void {
  const ids = new Set(nodeIds);
  if (ids.size === 0) return () => {};
  return observeEffectiveSceneFrom(source, ids, listener);
}

function observeEffectiveSceneFrom(
  source: EffectiveSceneNodeSource,
  ids: ReadonlySet<NodeId> | null,
  listener: EffectiveSceneChangeListener,
): () => void {
  let unsubscribeScene: (() => void) | undefined;
  let unsubscribeGraph: (() => void) | undefined;
  const bindScene = () => {
    unsubscribeScene?.();
    unsubscribeScene = source.getLocalScene()?.subscribe((change) => {
      if (ids) {
        if (change.affectedIds.some((id) => ids.has(id)))
          listener(ids, 'local');
      } else if (change.affectedIds.length)
        listener(change.affectedIds, 'local');
    });
  };
  const bindGraph = () => {
    unsubscribeGraph?.();
    const graph = source.getGraph();
    unsubscribeGraph = ids
      ? graph?.subscribeNodes(ids, () => listener(ids, 'canonical'))
      : graph?.subscribeAll((dirtyIds, batch) =>
          listener(dirtyIds, 'canonical', batch),
        );
  };
  const rebind = () => {
    bindScene();
    bindGraph();
    listener(null, 'rebind');
  };
  const unsubscribeCurrent = source.subscribeLocalScene(rebind);
  const unsubscribeGraphStore = source.subscribeGraph(rebind);
  bindScene();
  bindGraph();
  return () => {
    unsubscribeCurrent();
    unsubscribeGraphStore();
    unsubscribeScene?.();
    unsubscribeGraph?.();
  };
}

export function subscribeEffectiveSceneNodeFrom(
  source: EffectiveSceneNodeSource,
  nodeId: NodeId,
  listener: () => void,
): () => void {
  return subscribeEffectiveSceneNodesFrom(source, [nodeId], listener);
}

const mainEffectiveSource: EffectiveSceneNodeSource = {
  getLocalScene: getCurrentLocalScene,
  getGraph: () => useSceneStore.getState().graph,
  subscribeLocalScene: subscribeCurrentLocalScene,
  subscribeGraph: (changed) =>
    useSceneStore.subscribe((state, previous) => {
      if (state.graph !== previous.graph) changed();
    }),
};

export function subscribeEffectiveSceneNodes(
  nodeIds: Iterable<NodeId>,
  listener: () => void,
): () => void {
  return subscribeEffectiveSceneNodesFrom(
    mainEffectiveSource,
    nodeIds,
    listener,
  );
}

export function subscribeEffectiveSceneNode(
  nodeId: NodeId,
  listener: () => void,
): () => void {
  return subscribeEffectiveSceneNodes([nodeId], listener);
}

/** Same-value republishes still have distinct owners during replacement/StrictMode. */
export function publishCurrentLocalScene(
  localScene: LocalScene | null,
  presence: PresenceProvider = getCurrentPresence(),
): () => void {
  const view = viewScene(presence);
  const generation = view.generation + 1;
  setCurrentLocalScene(localScene, presence);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (view.generation === generation) setCurrentLocalScene(null, presence);
  };
}
