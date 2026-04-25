/**
 * Helpers for reading node transforms with local presence overrides layered
 * on top. During a gesture the dragged nodes' real transforms in the
 * SceneGraphLike are stale — the in-flight values live in `PresenceProvider`.
 * Renderers and helpers that compute handles, selection bounds, or snap
 * targets from the dragged nodes must merge overrides to stay in sync with
 * what `NodeSyncRenderer` is actually drawing.
 *
 * Presence override x/y are LOCAL (parent-relative) — they replace
 * `node.components.transform.x/y` verbatim. `width`/`height` are also local.
 * `rotation` matches the node's local rotation field. These helpers convert
 * those into effective world-space values by adding the parent's world
 * offset, mirroring how the renderer ends up placing the shape on screen.
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import { getParentWorldOffset, type WorldTransformCache } from '@repo/engine/geometry';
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
 * Presence x/y are local — we add the parent's world offset so callers can
 * consume the result as a proper world-space transform.
 */
export function getEffectiveWorldTransform(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: PresenceProvider,
  nodeId: string,
): EffectiveWorldTransform {
  const world = worldTransformCache.get(graph, nodeId);
  const override = presence.getLocalPresence()?.overrides.get(nodeId);
  if (!override) return { x: world.x, y: world.y, rotation: world.rotation };

  let x = world.x;
  let y = world.y;
  if (override.x !== undefined || override.y !== undefined) {
    const node = graph.getNode(nodeId);
    const parentOffset = node
      ? getParentWorldOffset(graph, node.parentId)
      : { x: 0, y: 0 };
    if (override.x !== undefined) x = override.x + parentOffset.x;
    if (override.y !== undefined) y = override.y + parentOffset.y;
  }
  return { x, y, rotation: override.rotation ?? world.rotation };
}

/**
 * Returns the effective local width/height for a node. Presence overrides
 * width/height directly (local dimensions).
 */
export function getEffectiveLocalSize(
  graph: SceneGraphLike,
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
