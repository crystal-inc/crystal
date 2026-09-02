import { getParentWorldOffset } from '@repo/engine/geometry';
import type { SceneGraphLike, LocalScene } from '@repo/engine/scene';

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
 * `getEffectiveParentId` is the WHOLE rule and is asked directly, because the
 * three cases it already distinguishes are the three that exist here:
 *
 *   - a GHOST answers with its own `parentId` — which an Option-drag copy needs
 *     and, before this was asked, never got: the id was looked up in the
 *     committed graph first, found nothing, and the copy was handed the ROOT
 *     offset. Correct by accident for a copy of a root-level node, and a
 *     frame-offset wrong for a copy of anything inside a frame;
 *   - a real node under a reparent CLAIM answers with the claim, where `null`
 *     means root and must not be confused with "no claim";
 *   - an ordinary real node answers with its committed parent.
 *
 * `undefined` is the fourth answer and means the id is unknown to the overlay
 * AND to the graph. The root offset is the only honest reply — there is no
 * parent to measure — and it matches what the bridge does next, which is to
 * skip an id whose box it also cannot resolve.
 */
export function effectiveBodyParentOffset(
  graph: SceneGraphLike,
  localScene: LocalScene,
  id: string,
): { x: number; y: number } {
  const parentId = localScene.getEffectiveParentId(id);
  if (parentId === undefined) return { x: 0, y: 0 };
  return getParentWorldOffset(graph, parentId);
}
