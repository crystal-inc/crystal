/**
 * Module-level singleton holding the live canvas engine's `LocalScene` — the
 * ephemeral overlay `mergeLocalScene` projects over the committed scene on read.
 *
 * The engine owns exactly one `LocalScene` (on its `SharedEngineContext`); it is the
 * SAME instance the preview consumer writes AI ghosts to and the renderer reads.
 * Non-canvas code that wants to preview onto that overlay — the property panel's
 * `useLiveEditSession` scrub previews — needs a handle to it, but the instance lives
 * inside the `useCanvasEngine` closure. This accessor mirrors `currentDoc.ts`:
 * engine bootstrap (`useCanvasEngine.wireAncillary`) publishes the live scene
 * here and clears it on teardown.
 *
 * `null` before the engine mounts (picker / boot screen) and after it tears
 * down. A `useLiveEditSession` binding reads it at first preview; when null the edit
 * is inert (previews no-op) rather than throwing — the property panel only
 * renders once the engine is live, so this guards the initialization race, not a
 * real runtime path.
 */

import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type { LocalScene } from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';

let current: LocalScene | null = null;
const listeners = new Set<() => void>();

export function getCurrentLocalScene(): LocalScene | null {
  return current;
}

export function setCurrentLocalScene(localScene: LocalScene | null): void {
  if (current === localScene) return;
  current = localScene;
  for (const listener of listeners) listener();
}

export function subscribeCurrentLocalScene(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Read a node from the renderer's single effective scene projection. */
export function getCurrentEffectiveNode(nodeId: NodeId): BaseNode | undefined {
  return current?.getEffectiveNode(nodeId);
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
  return subscribeEffectiveSceneNodes([nodeId], listener);
}

/**
 * One invalidation for a multi-node snapshot per canonical or overlay batch.
 * The subscription owns its membership and releases it with all bound listeners;
 * no derived node data is retained. Owner changes rebind before notifying.
 */
export function subscribeEffectiveSceneNodes(
  nodeIds: Iterable<NodeId>,
  listener: () => void,
): () => void {
  const ids = new Set(nodeIds);
  if (ids.size === 0) return () => {};
  let unsubscribeScene: (() => void) | undefined;
  let unsubscribeGraph: (() => void) | undefined;
  const bindScene = (): void => {
    unsubscribeScene?.();
    unsubscribeScene = current?.subscribe((change) => {
      if (change.affectedIds.some((id) => ids.has(id))) listener();
    });
  };
  const bindGraph = (): void => {
    unsubscribeGraph?.();
    unsubscribeGraph = useSceneStore
      .getState()
      .graph?.subscribeNodes(ids, listener);
  };
  const unsubscribeCurrent = subscribeCurrentLocalScene(() => {
    bindScene();
    listener();
  });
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
