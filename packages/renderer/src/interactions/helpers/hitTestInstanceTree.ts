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

function containsLocalBox(
  worldAffine: ResolvedClipRegion['worldAffine'],
  width: number,
  height: number,
  worldPoint: Point,
): boolean {
  try {
    const local = mapAffinePoint(invertAffine(worldAffine), worldPoint);
    return local.x >= 0 && local.x <= width && local.y >= 0 && local.y <= height;
  } catch {
    return false;
  }
}

function survivesClips(
  target: ResolvedSceneTarget,
  worldPoint: Point,
): boolean {
  return target.clipChain.every((clip) =>
    containsLocalBox(
      clip.worldAffine,
      clip.width,
      clip.height,
      worldPoint,
    ),
  );
}

/**
 * Does this logical layer hold the point?
 *
 * A layer inside an instance is hit where it is DRAWN, through the same
 * `nodeShapeDistance` the concrete graph goes through — so a rotated rectangle, a
 * star's notch, a hole and a stroke's reach all mean here exactly what they mean
 * outside an instance. The box rule survives only where that function has
 * nothing to say (text, groups, a nested instance).
 *
 * Clipping stays RECTANGULAR and is unchanged: an ancestor's clip is its own
 * `width × height` in its own local space, which already handles rotation and
 * skew, and a clipping ancestor's corner radius is deliberately not honoured.
 */
function hitsLayer(
  target: ResolvedSceneTarget,
  worldPoint: Point,
  outlineTolerance: number,
): boolean {
  const node = target.node;
  if (!node.components.appearance.visible || isInertContainer(node)) return false;
  if (!survivesClips(target, worldPoint)) return false;

  const { width, height } = node.components.transform;
  if (getHitTestConfig(node).outlineOnly) {
    let local: Point;
    try {
      local = mapAffinePoint(invertAffine(target.worldAffine), worldPoint);
    } catch {
      return false;
    }
    const scaleX = Math.hypot(target.worldAffine.a, target.worldAffine.b);
    const scaleY = Math.hypot(target.worldAffine.c, target.worldAffine.d);
    if (scaleX === 0 || scaleY === 0) return false;
    const toleranceX = outlineTolerance / scaleX;
    const toleranceY = outlineTolerance / scaleY;
    const inOuter =
      local.x >= -toleranceX &&
      local.x <= width + toleranceX &&
      local.y >= -toleranceY &&
      local.y <= height + toleranceY;
    if (!inOuter) return false;
    const inInterior =
      local.x > toleranceX &&
      local.x < width - toleranceX &&
      local.y > toleranceY &&
      local.y < height - toleranceY;
    return !inInterior;
  }

  const shape = nodeShapeDistance(node, target.worldAffine, worldPoint, 0);
  if (shape !== null) return shape === 0;
  return containsLocalBox(target.worldAffine, width, height, worldPoint);
}

/** Hit-test one already-resolved instance subtree without indexing virtual nodes. */
export function hitTestInstanceTree(
  tree: ResolvedInstanceTree,
  worldPoint: Point,
  outlineTolerance = 0,
): ResolvedSceneTarget | null {
  for (let index = tree.layers.length - 1; index >= 0; index--) {
    const target = tree.layers[index]!;
    if (hitsLayer(target, worldPoint, outlineTolerance)) return target;
  }
  return null;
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
