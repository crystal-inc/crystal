/**
 * Helpers for reading node transforms with local presence overrides layered
 * on top. During a gesture the dragged nodes' real transforms in the
 * SceneGraphLike are stale — the in-flight values live in `PresenceProvider`.
 * Renderers and helpers that compute handles, selection bounds, or snap
 * targets from the dragged nodes must merge overrides to stay in sync with
 * what the body renderer is actually drawing.
 *
 * Presence override x/y are WORLD-space (see {@link PresenceProvider}) — they
 * are already the node's intended world position, so the effective world
 * transform reads them VERBATIM (no parent-offset math). `width`/`height` are
 * local sizes; `rotation` is the local rotation field. World-space x/y is what
 * makes chrome backend-agnostic (no preview-vs-committed-parent ambiguity) and
 * multiplayer-ready (a remote peer reads the world position directly).
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type { PresenceProvider } from './PresenceProvider';

export interface EffectiveWorldTransform {
  x: number;
  y: number;
  rotation: number;
  /**
   * Shear, in degrees — carried for the same reason as `rotation`: everything
   * downstream that turns this into corners feeds `getRotatedCornersWorld`,
   * which needs BOTH angles to describe the shape. Dropping it here would make
   * every chrome surface draw a rectangle around a parallelogram.
   */
  skew: number;
}

export interface EffectiveLocalSize {
  width: number;
  height: number;
}

/**
 * Returns the effective world transform for a node, merging any presence
 * override on top of the cached graph world transform.
 *
 * Presence x/y are WORLD-space, so they ARE the effective world position — read
 * verbatim, no parent-offset math. This is what makes the conversion immune to a
 * drag's preview-reparent (the override doesn't depend on which parent the node
 * currently belongs to).
 */
export function getEffectiveWorldTransform(
  graph: SceneGraphLike,
  worldTransformCache: WorldTransformCache,
  presence: PresenceProvider,
  nodeId: string,
): EffectiveWorldTransform {
  const world = worldTransformCache.get(graph, nodeId);
  const override = presence.getLocalPresence()?.overrides.get(nodeId);
  if (!override) {
    return { x: world.x, y: world.y, rotation: world.rotation, skew: world.skew };
  }

  return {
    x: override.transform?.x ?? world.x,
    y: override.transform?.y ?? world.y,
    rotation: override.transform?.rotation ?? world.rotation,
    // `skew` is optional on a transform, so an override that carries no shear
    // falls through to the composed world value — the committed shear keeps
    // showing during a gesture that does not touch it. A multi-selection resize
    // DOES produce one (it stretches every member along the selection box's
    // axes, which shears a member sitting at an angle to that box), and it
    // arrives here through the same slot.
    skew: override.transform?.skew ?? world.skew,
  };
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
    width: override?.transform?.width ?? t.width,
    height: override?.transform?.height ?? t.height,
  };
}
