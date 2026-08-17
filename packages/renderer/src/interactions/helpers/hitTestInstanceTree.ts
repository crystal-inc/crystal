import {
  invertAffine,
  mapAffinePoint,
  type Point,
} from '@repo/engine/geometry';
import {
  getHitTestConfig,
  isInertContainer,
} from '@repo/engine/nodes';
import type {
  ResolvedClipRegion,
  ResolvedInstanceTree,
  ResolvedSceneTarget,
  SceneTarget,
  SceneTargetKey,
} from '@repo/engine/scene';
import { nodeShapeDistance, sceneTargetKey } from '@repo/engine/scene';

/**
 * Straight-line distance from the point to a box given in some frame's local
 * space — `0` anywhere inside it. The same measure `distanceToBounds` applies to
 * a node's world box, taken here through an affine because a logical layer has
 * no world box of its own to read.
 */
function distanceToLocalBox(
  worldAffine: ResolvedClipRegion['worldAffine'],
  width: number,
  height: number,
  worldPoint: Point,
): number {
  try {
    const local = mapAffinePoint(invertAffine(worldAffine), worldPoint);
    const dx = Math.max(-local.x, 0, local.x - width);
    const dy = Math.max(-local.y, 0, local.y - height);
    return Math.hypot(dx, dy);
  } catch {
    return Infinity;
  }
}

function survivesClips(
  target: ResolvedSceneTarget,
  worldPoint: Point,
): boolean {
  return target.clipChain.every(
    (clip) =>
      distanceToLocalBox(clip.worldAffine, clip.width, clip.height, worldPoint) ===
      0,
  );
}

/**
 * The smallest grab tolerance at which this logical layer takes the point — `0`
 * when the pointer is on it, `Infinity` when no tolerance ever will.
 *
 * This is `nodeHitDistance`'s contract, for a layer that has no id in the graph
 * and so cannot be asked through it. A layer inside an instance is measured
 * where it is DRAWN, through the same `nodeShapeDistance` the concrete graph
 * goes through — so a rotated rectangle, a star's notch, a hole and a stroke's
 * reach all mean here exactly what they mean outside an instance. The box rule
 * survives only where that function has nothing to say (text, groups, a nested
 * instance), and is measured the same way: a straight line to the box.
 *
 * Clipping stays RECTANGULAR and is a GATE rather than a distance: an ancestor's
 * clip is its own `width × height` in its own local space, which already handles
 * rotation and skew, and a clipping ancestor's corner radius is deliberately not
 * honoured. So the allowance stops dead at a clip edge — a layer is not
 * grabbable one unit outside the clip that hides it, even though it would be one
 * unit outside its own outline. Measuring to the CLIPPED region would mean
 * intersecting the contour with the clip, which nothing here does yet.
 */
function layerDistance(
  target: ResolvedSceneTarget,
  worldPoint: Point,
  outlineTolerance: number,
  maxDistance: number,
): number {
  const node = target.node;
  if (!node.components.appearance.visible || isInertContainer(node)) {
    return Infinity;
  }
  if (!survivesClips(target, worldPoint)) return Infinity;

  const { width, height } = node.components.transform;
  if (getHitTestConfig(node).outlineOnly) {
    // A slice's band is its own, on both sides of its outline, and no grab
    // allowance widens it — the same exception `nodeHitDistance` makes.
    let local: Point;
    try {
      local = mapAffinePoint(invertAffine(target.worldAffine), worldPoint);
    } catch {
      return Infinity;
    }
    const scaleX = Math.hypot(target.worldAffine.a, target.worldAffine.b);
    const scaleY = Math.hypot(target.worldAffine.c, target.worldAffine.d);
    if (scaleX === 0 || scaleY === 0) return Infinity;
    const toleranceX = outlineTolerance / scaleX;
    const toleranceY = outlineTolerance / scaleY;
    const inOuter =
      local.x >= -toleranceX &&
      local.x <= width + toleranceX &&
      local.y >= -toleranceY &&
      local.y <= height + toleranceY;
    if (!inOuter) return Infinity;
    const inInterior =
      local.x > toleranceX &&
      local.x < width - toleranceX &&
      local.y > toleranceY &&
      local.y < height - toleranceY;
    return inInterior ? Infinity : 0;
  }

  const shape = nodeShapeDistance(
    node,
    target.worldAffine,
    worldPoint,
    maxDistance,
  );
  if (shape !== null) return shape;
  return distanceToLocalBox(target.worldAffine, width, height, worldPoint);
}

/**
 * Hit-test one already-resolved instance subtree without indexing virtual nodes.
 *
 * `grabTolerance` is the same allowance the canvas gives every other element —
 * a distance to what the layer draws, so a hairline inside an instance is
 * grabbable from exactly where the identical hairline outside one is. The user
 * cannot see the boundary, so it must not be a boundary.
 *
 * NEAREST GRABBABLE WINS, for the reason it does in `hitTestGrab`: once an
 * allowance is granted, two layers can both be within it, and taking whichever
 * is topmost would let a far one beat a near one. Layers are walked topmost
 * first and the smallest distance is kept, so an exact tie — which is every
 * pointer that is actually ON something, at distance 0 — still goes to the
 * topmost, and the walk stops there because nothing can beat zero.
 */
export function hitTestInstanceTree(
  tree: ResolvedInstanceTree,
  worldPoint: Point,
  outlineTolerance = 0,
  grabTolerance = 0,
): ResolvedSceneTarget | null {
  let nearest: ResolvedSceneTarget | null = null;
  let nearestDistance = Infinity;
  for (let index = tree.layers.length - 1; index >= 0; index--) {
    const target = tree.layers[index]!;
    const distance = layerDistance(
      target,
      worldPoint,
      outlineTolerance,
      grabTolerance,
    );
    if (distance > grabTolerance) continue;
    if (distance === 0) return target;
    if (distance < nearestDistance) {
      nearest = target;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** Preserve root-first drill navigation for a virtual instance hierarchy. */
export function resolveInstanceClickTarget(
  tree: ResolvedInstanceTree,
  hit: ResolvedSceneTarget,
  selectedKeys: ReadonlySet<SceneTargetKey>,
): SceneTarget {
  const byKey = new Map(
    tree.layers.map((layer) => [sceneTargetKey(layer.target), layer]),
  );
  let current = hit;
  while (current.parentTarget !== null) {
    const parent = current.parentTarget;
    if (selectedKeys.has(sceneTargetKey(parent))) return current.target;
    const resolvedParent = byKey.get(sceneTargetKey(parent));
    if (resolvedParent === undefined) return tree.root.target;
    current = resolvedParent;
  }
  return tree.root.target;
}
