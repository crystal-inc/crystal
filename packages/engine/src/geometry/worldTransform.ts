import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { TransformComponent } from '../nodes/types';
import type { Bounds, Point, WorldTransform } from './types';
import {
  concatAffine,
  decomposeAffine,
  IDENTITY_AFFINE,
  invertAffine,
  isFiniteAffine,
  mapAffinePoint,
  mapAffineVector,
  nodeWorldAffine,
  wrapSignedDegrees,
  type Affine2D,
} from './affine';
import { transformComponentFromAffine } from './affineBox';

/**
 * Where a node's LOCAL BOX ends up in world space.
 *
 * DESCENDANTS ORBIT THEIR ANCESTORS. The chain is composed as matrices by
 * `nodeWorldAffine`, so a child of a rotated frame is carried AROUND that
 * frame's centre rather than merely offset by its position: the same rule
 * render-core applies when it paints, which is what makes the two agree. Adding
 * the ancestors' `x`/`y`/`rotation` up instead (what this did before) is only
 * correct while every ancestor rotation is 0; past that the child lands
 * somewhere the scene never draws it.
 *
 * `x`/`y` ARE THE BOX ORIGIN, not the image of the local origin. They are the
 * corner the node's own `width`/`height` extend from BEFORE `rotation`/`skew`
 * are applied about its centre: precisely how `transformAffine` reads a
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
 * when skews NEST, which genuinely stretches an axis; see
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
    // `decomposeAffine` already returns the shared `[-180, 180)` canonical
    // representative, so equal placements built by different routes compare
    // equal without introducing a second wrapping convention here.
    //
    // This IS a change of value, not only of range: the old summing model
    // returned the raw accumulated angle, so a node at -30 no longer reports 330
    // with no ancestor rotation. Nothing is lost: an accumulated angle is not
    // recoverable from a matrix at all (720° and 0° are the same matrix), so
    // some representative had to be chosen once the chain is composed, and a
    // canonical one is the only choice that makes equal orientations compare
    // equal. Every consumer feeds this to trigonometry or a render payload,
    // where it is periodic and the choice is invisible.
    //
    // The exception is SUBTRACTING two of these to get a local angle: the
    // difference of two independently wrapped values can land ±360 from the
    // intended one, which would be stored and shown to the user. Callers must
    // therefore compose LOCAL rotations rather than difference world ones;
    // see `duplicateNodes`, the only place that needed it.
    rotation,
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
 * rather than to add a vector: tracked separately, since each one also has to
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

/**
 * The local `x`/`y` a node needs UNDER `parentId` for its box CENTRE to land
 * where it is now: the primitive every reparent-preserving operation needs.
 *
 * THE CENTRE IS ALL THAT IS PRESERVED. This returns a position and nothing else,
 * while the node's own `rotation`/`skew` are LOCAL and stay untouched, so its
 * ORIENTATION turns by however much the two parents' orientations differ: pull a
 * node out of a frame rotated 30° to the root and the centre holds, but the node
 * spins -30° on screen. A caller that needs the whole pose held must write the
 * angles itself: `duplicateNodes` is the only one that does, composing the two
 * LOCAL rotations for its single-level hop (see {@link getWorldTransform} for why
 * it composes rather than differencing two world angles).
 *
 * SUBTRACTING TWO WORLD POSITIONS IS NOT THIS. `world(node) - world(parent)` is
 * a vector in WORLD axes; a local position is measured along the PARENT's axes.
 * The two coincide only while the parent is unrotated, so the difference has to
 * be mapped through the parent's inverse rather than merely taken. Under a
 * parent rotated by θ the un-mapped difference is off by exactly `R(θ)`, which
 * silently teleports the node the moment it is reparented.
 *
 * The box CENTRE is the point carried across, for the reason given on
 * {@link getWorldTransform}: it is where rotation and skew act, so it maps
 * cleanly and the origin follows by subtracting half the size.
 *
 * Reads the node's CURRENT placement, so callers must call it BEFORE moving
 * anything, including before moving any OTHER node that this one descends from.
 */
export function localPositionUnderParent(
  graph: SceneGraphLike,
  id: string,
  parentId: string | null,
): Point {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0 };
  const { x, y } = getWorldTransform(graph, id);
  const { width, height } = node.components.transform;
  return localPositionForWorldBox(graph, { x, y, width, height }, parentId);
}

/**
 * {@link localPositionUnderParent} for a box not in the graph yet: the local
 * `x`/`y` under `parentId` that keeps the centre of a box whose world origin
 * is `x`/`y`.
 */
export function localPositionForWorldBox(
  graph: SceneGraphLike,
  { x, y, width, height }: Bounds,
  parentId: string | null,
): Point {
  // A root-level node's local space IS world space.
  if (!parentId) return { x, y };
  const centre = mapAffinePoint(
    invertAffine(nodeWorldAffine(graph, parentId)),
    {
      x: x + width / 2,
      y: y + height / 2,
    },
  );
  return { x: centre.x - width / 2, y: centre.y - height / 2 };
}

/**
 * The local `x`/`y` that translates a node by `shift` IN WORLD SPACE, leaving
 * its size, orientation and parent untouched.
 *
 * A world offset is measured along the world axes; the stored position is
 * measured along the PARENT's axes. Only while every ancestor is unrotated and
 * unscaled are the two the same vector, so the offset is mapped through the
 * inverse of the parent's linear part: under a parent rotated by θ, a purely
 * horizontal world shift becomes a local shift along both of the parent's axes.
 * Writing the world target straight into `x`/`y` (or adding the world offset to
 * them) is the bug this exists to prevent: a nested layer jumps by its
 * parent's world origin, and a layer in a rotated frame drifts off axis.
 *
 * Translation commutes with the node's own rotation and skew (both act about
 * its centre), so the box origin moves by exactly the mapped vector.
 */
export function localPositionAfterWorldShift(
  graph: SceneGraphLike,
  id: string,
  shift: Point,
): Point {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0 };
  const { x, y } = node.components.transform;
  const local = node.parentId
    ? mapAffineVector(
        invertAffine(nodeWorldAffine(graph, node.parentId)),
        shift,
      )
    : shift;
  return { x: x + local.x, y: y + local.y };
}

/** A stored-transform patch that always places the node (`x`/`y`). */
export type LocalPose = Point & Partial<TransformComponent>;

/**
 * The transform fields a node needs UNDER `parentId` for its whole world
 * placement to stay put: position, and also orientation (rotation, skew,
 * mirror) when the new parent is oriented differently from the old one.
 *
 * {@link localPositionUnderParent} carries only the centre, so a node taken
 * out of a frame rotated 30° spins -30° on screen. This carries the full
 * affine: the node's world matrix is brought into the new parent's space and
 * the stored fields are reconstructed from it (`transformComponentFromAffine`).
 *
 * Orientation fields are emitted only when the two parents' linear parts
 * differ, so the common reparent between unrotated parents writes exactly the
 * `x`/`y` it always did and never re-derives an angle (which would replace an
 * authored `30` by `29.999999999999996`). Size is emitted only when a nested
 * skew genuinely rescales an axis. A singular new parent has no inverse; the
 * centre-only placement is returned then, as before.
 *
 * Reads the node's CURRENT placement: call it before moving anything.
 */
export function localPoseUnderParent(
  graph: SceneGraphLike,
  id: string,
  parentId: string | null,
): LocalPose {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0 };
  const position = localPositionUnderParent(graph, id, parentId);
  const oldParent = parentWorld(graph, node.parentId);
  const newParent = parentWorld(graph, parentId);
  if (sameLinearPart(oldParent, newParent)) return position;

  let inParent: Affine2D;
  try {
    inParent = concatAffine(
      invertAffine(newParent),
      nodeWorldAffine(graph, id),
    );
  } catch {
    return position;
  }
  if (!isFiniteAffine(inParent)) return position;
  const current = node.components.transform;
  const pose = transformComponentFromAffine(current, inParent);
  if (!pose) return position;

  const out: LocalPose = {
    x: pose.x,
    y: pose.y,
    flipHorizontal: pose.flipHorizontal,
  };
  // Keep the authored angle when it already is the same orientation.
  const turned =
    Math.abs(wrapSignedDegrees(pose.rotation - current.rotation)) >= 1e-9 ||
    Math.abs(wrapSignedDegrees((pose.skew ?? 0) - (current.skew ?? 0))) >= 1e-9;
  if (turned) {
    out.rotation = pose.rotation;
    out.skew = pose.skew;
  }
  if (Math.abs(pose.width - current.width) > 1e-9) out.width = pose.width;
  if (Math.abs(pose.height - current.height) > 1e-9) out.height = pose.height;
  return out;
}

function parentWorld(graph: SceneGraphLike, parentId: string | null): Affine2D {
  return parentId ? nodeWorldAffine(graph, parentId) : IDENTITY_AFFINE;
}

function sameLinearPart(p: Affine2D, q: Affine2D): boolean {
  const eps = 1e-12;
  return (
    Math.abs(p.a - q.a) < eps &&
    Math.abs(p.b - q.b) < eps &&
    Math.abs(p.c - q.c) < eps &&
    Math.abs(p.d - q.d) < eps
  );
}
