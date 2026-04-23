/**
 * Helpers for reading node transforms with local presence overrides layered
 * on top. During a gesture the dragged nodes' real transforms in the
 * SceneGraph are stale — the in-flight values live in `PresenceProvider`.
 * Renderers and helpers that compute handles, selection bounds, or snap
 * targets from the dragged nodes must merge overrides to stay in sync with
 * what `NodeSyncRenderer` is actually drawing.
 *
 * These helpers mirror `NodeSyncRenderer.getEffectiveNode` so selection,
 * snap, and other presentation-layer code agree with the rendered shape.
 */
import type { SceneGraph } from '@repo/engine/scene';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { PresenceProvider } from './PresenceProvider';

export interface EffectiveWorldTransform {
  x: number;
  y: number;
  rotation: number;
}

export interface EffectiveLocalSize {
  width: number;
  height: number;
}

/**
 * Returns the effective world transform for a node, merging any local
 * presence override on top of the cached graph world transform.
 *
 * The presence override stores world x/y directly (not parent-relative),
 * so if override.x is set we use it as the world x — no parent offset math.
 */
export function getEffectiveWorldTransform(
  graph: SceneGraph,
  worldTransformCache: WorldTransformCache,
  presence: PresenceProvider,
  nodeId: string,
): EffectiveWorldTransform {
  const world = worldTransformCache.get(graph, nodeId);
  const override = presence.getLocalPresence()?.overrides.get(nodeId);
  if (!override) return { x: world.x, y: world.y, rotation: world.rotation };
  return {
    x: override.x ?? world.x,
    y: override.y ?? world.y,
    rotation: override.rotation ?? world.rotation,
  };
}

/**
 * Returns the effective local width/height for a node. Presence overrides
 * width/height directly (local dimensions).
 */
export function getEffectiveLocalSize(
  graph: SceneGraph,
  presence: PresenceProvider,
  nodeId: string,
): EffectiveLocalSize | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;
  const t = node.components.transform;
  const override = presence.getLocalPresence()?.overrides.get(nodeId);
  return {
    width: override?.width ?? t.width,
    height: override?.height ?? t.height,
  };
}
