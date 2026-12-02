import { getParentWorldOffset, nodeWorldAffine } from '@repo/engine/geometry';
import type { SceneGraphLike, LocalScene } from '@repo/engine/scene';
import type { ParentOffset } from './PresenceModifierBridge';

/**
 * The world offset of the parent render-core's MIRROR draws node `id` under.
 *
 * render-core is read-only over a delta stream produced by `DeltaSerializerV2`,
 * which — by its overlay contract — upserts every node under its EFFECTIVE parent
 * (`localScene.getEffectiveParentId(id)`, NEVER the committed `node.parentId`).
 * So during a drag's reparent preview (LocalScene enabled + a reparent claim) the
 * dragged body is mirrored UNDER THE FRAME, not its committed parent.
 *
 * The `PresenceModifierBridge` subtracts THIS offset to convert a WORLD presence
 * override into the local frame `set_modifier` speaks. It MUST match the parent the
 * serializer placed the node under — using the committed parent instead lands the
 * body exactly one frame-offset away (off-screen → the body "disappears" while the
 * chrome outline, which reads world directly, stays put). When no reparent preview
 * is active, effective == committed, so this is a no-op shift.
 *
 * `getEffectiveParentId` covers ghosts, reparent claims (`null` = root) and
 * committed parents; `undefined` means the id is unknown everywhere.
 */
export function effectiveBodyParentOffset(
  graph: SceneGraphLike,
  localScene: LocalScene,
  id: string,
): ParentOffset {
  const parentId = localScene.getEffectiveParentId(id);
  if (parentId === undefined) return { x: 0, y: 0 };
  const offset = getParentWorldOffset(graph, parentId);
  // A turned, skewed or mirrored parent needs its full affine: the offset
  // alone would leave the drag delta in world axes (see `ParentOffset`).
  return parentId === null || !graph.getNode(parentId)
    ? offset
    : { ...offset, worldAffine: nodeWorldAffine(graph, parentId) };
}
