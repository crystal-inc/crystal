import type { SceneGraphLike } from "../scene/SceneGraphLike";
import type { WorldTransform } from './types';
import { decomposeAffine, mapAffinePoint, nodeWorldAffine } from './affine';

/**
 * Where a node's LOCAL BOX ends up in world space.
 *
 * DESCENDANTS ORBIT THEIR ANCESTORS. The chain is composed as matrices by
 * `nodeWorldAffine`, so a child of a rotated frame is carried AROUND that
 * frame's centre rather than merely offset by its position — the same rule
 * render-core applies when it paints, which is what makes the two agree. Adding
 * the ancestors' `x`/`y`/`rotation` up instead (what this did before) is only
 * correct while every ancestor rotation is 0; past that the child lands
 * somewhere the scene never draws it.
 *
 * `x`/`y` ARE THE BOX ORIGIN, not the image of the local origin. They are the
 * corner the node's own `width`/`height` extend from BEFORE `rotation`/`skew`
 * are applied about its centre — precisely how `transformAffine` reads a
 * local transform, so `{x, y, rotation, skew}` paired with the node's size
 * reconstructs the world matrix. For a rotated node the image of local `(0, 0)`
 * is instead the SPUN top-left corner; returning that would make every consumer
 * that feeds this into `getRotatedCornersWorld` apply the rotation twice.
 *
 * The centre is the point that recovers it in one step: rotation and skew both
 * act about the centre, so its image is `(x + width/2, y + height/2)` whatever
 * the orientation.
 *
 * `scaleX`/`scaleY` are 1 for any chain of plain rotations, and `scaleX` is
 * negative when an odd number of ancestors is mirrored. They stop being 1 only
 * when skews NEST, which genuinely stretches an axis — see
 * {@link decomposeAffine}. They are reported rather than assumed so that this
 * struct never claims a placement it cannot reproduce.
 *
 * Throws on a parent cycle (via `nodeWorldAffine`) instead of looping forever.
 */
export function getWorldTransform(
  graph: SceneGraphLike,
  id: string,
): WorldTransform {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, rotation: 0, skew: 0, scaleX: 1, scaleY: 1 };

  const { width, height } = node.components.transform;
  const world = nodeWorldAffine(graph, id);
  const centre = mapAffinePoint(world, { x: width / 2, y: height / 2 });
  const { rotation, skew, scaleX, scaleY } = decomposeAffine(world);

  return {
    x: centre.x - width / 2,
    y: centre.y - height / 2,
    // Canonical [0, 360): one representation per orientation, so two equal
    // placements built by different routes compare equal.
    rotation: ((rotation % 360) + 360) % 360,
    skew,
    scaleX,
    scaleY,
  };
}

/**
 * A parent's world box origin, used by callers converting a child's local
 * position to world and back.
 *
 * This is an OFFSET, so it can only carry the parent's translation. That is the
 * whole story while the ancestors are unrotated; under a rotated ancestor the
 * true relation is a matrix (the child orbits) and no offset can express it.
 * Such callers are converting a value the user is dragging in screen space, and
 * the correct fix for them is to map through `nodeWorldAffine` / `invertAffine`
 * rather than to add a vector — tracked separately, since each one also has to
 * decide what its gesture means under rotation.
 */
export function getParentWorldOffset(
  graph: SceneGraphLike,
  parentId: string | null,
): { x: number; y: number } {
  if (!parentId) return { x: 0, y: 0 };
  const wt = getWorldTransform(graph, parentId);
  return { x: wt.x, y: wt.y };
}
