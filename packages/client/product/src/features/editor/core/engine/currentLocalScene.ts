/**
 * View-scoped registry for the canvas engine's LocalScene. Its exact document/view
 * PresenceProvider owns the entry; property and token previews use the same
 * overlay that the renderer projects. Engine bootstrap publishes it and clears
 * it on teardown. An unmounted view returns null, making edits inert during the
 * initialization window instead of redirecting them to another canvas.
 */

import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type { LocalScene } from '@repo/engine/scene';
import type { PresenceProvider } from '@repo/renderer';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getCurrentPresence } from './presenceProvider';

interface ViewScene {
  current: LocalScene | null;
  readonly listeners: Set<() => void>;
}
// Registry is owned by the exact document/view provider and releases with it.
const views = new WeakMap<PresenceProvider, ViewScene>();
function viewScene(presence: PresenceProvider): ViewScene {
  let view = views.get(presence);
  if (!view) {
    view = { current: null, listeners: new Set() };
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
export function subscribeEffectiveSceneNode(
  nodeId: NodeId,
  listener: () => void,
): () => void {
  const presence = getCurrentPresence();
  let unsubscribeScene: (() => void) | undefined;
  let unsubscribeGraph: (() => void) | undefined;
  const bindScene = (): void => {
    unsubscribeScene?.();
    unsubscribeScene = getCurrentLocalScene(presence)?.subscribe((change) => {
      if (change.affectedIds.includes(nodeId)) listener();
    });
  };
  const bindGraph = (): void => {
    unsubscribeGraph?.();
    unsubscribeGraph = useSceneStore
      .getState()
      .graph?.subscribeNode(nodeId, listener);
  };
  const unsubscribeCurrent = subscribeCurrentLocalScene(() => {
    bindScene();
    listener();
  }, presence);
  const unsubscribeGraphStore = useSceneStore.subscribe((state, previous) => {
    if (state.graph === previous.graph) return;
    bindGraph();
    listener();
  });
  bindScene();
  bindGraph();
  return () => {
    unsubscribeCurrent();
    unsubscribeGraphStore();
    unsubscribeScene?.();
    unsubscribeGraph?.();
  };
}
