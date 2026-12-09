import { mapAffinePoint, nodeWorldAffine } from '@repo/engine/geometry';
import type { SceneGraphLike, LocalScene } from '@repo/engine/scene';
import type { BodyParentPlacement } from './PresenceModifierBridge';

/**
 * The world placement of the parent render-core's mirror draws node `id` under.
 *
 * render-core is read-only over a delta stream produced by `DeltaSerializerV2`,
 * which — by its overlay contract — upserts every node under its EFFECTIVE parent
 * (`localScene.getEffectiveParentId(id)`, NEVER the committed `node.parentId`).
 * So during a drag's reparent preview (LocalScene enabled + a reparent claim) the
 * dragged body is mirrored UNDER THE FRAME, not its committed parent.
 *
 * The modifier bridge uses this placement to convert a world drag position to
 * the local translation `set_modifier` expects. For an unrotated parent it
 * only needs the offset. It needs the complete affine for a non-identity basis.
 *
 * `getEffectiveParentId` covers ghosts, reparent claims (`null` = root) and
 * committed parents; `undefined` means the id is unknown everywhere.
 */
export function effectiveBodyParentOffset(
  graph: SceneGraphLike,
  localScene: LocalScene,
  id: string,
): BodyParentPlacement {
  const parentId = localScene.getEffectiveParentId(id);
  if (!parentId) return { x: 0, y: 0 };
  const parent = graph.getNode(parentId);
  if (!parent) return { x: 0, y: 0 };
  const affine = nodeWorldAffine(graph, parentId);
  if (affine.a === 1 && affine.b === 0 && affine.c === 0 && affine.d === 1) {
    return { x: affine.tx, y: affine.ty };
  }
  const { width, height } = parent.components.transform;
  const centre = mapAffinePoint(affine, { x: width / 2, y: height / 2 });
  return {
    x: centre.x - width / 2,
    y: centre.y - height / 2,
    worldAffine: affine,
  };
}
