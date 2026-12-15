import type { Point } from '@repo/engine/geometry';
import { getHitTestConfig, isInertContainer } from '@repo/engine/nodes';
import {
  createInstanceClipTest,
  instanceLayersLockedOnCanvas,
  nodeBoxDistance,
  nodeShapeDistance,
  onNodeOutlineBand,
  type KeyedResolvedInstanceTree,
  type ResolvedSceneTarget,
  type SceneTarget,
  type ClickTarget,
} from '@repo/engine/scene';

/**
 * The smallest grab tolerance at which this logical layer takes the point: `0`
 * when the pointer is on it, `Infinity` when no tolerance ever will.
 *
 * This is `nodeHitDistance`'s contract, for a layer that has no id in the graph
 * and so cannot be asked through it. A layer inside an instance is measured
 * where it is DRAWN, through the same `nodeShapeDistance` the concrete graph
 * goes through, so a rotated rectangle, a star's notch, a hole and a stroke's
 * reach all mean here exactly what they mean outside an instance. Where that
 * function has nothing to say (text, groups, a nested instance) the box rule
 * takes over, and it is the same statement of it too: `nodeBoxDistance`, a
 * straight line to the box the layer is drawn in, taken through the layer's own
 * affine. There is nothing left for these two paths to disagree about.
 *
 * Clipping is a GATE rather than a distance: an ancestor's stroke-free fill
 * contour handles rotation, skew, rounded corners and corner smoothing. So the
 * allowance stops dead at a clip edge: a layer is not
 * grabbable one unit outside the clip that hides it, even though it would be one
 * unit outside its own outline. Measuring to the CLIPPED region would mean
 * intersecting the contour with the clip, which nothing here does yet.
 */
function instanceLayerHitDistance(
  target: ResolvedSceneTarget,
  worldPoint: Point,
  outlineTolerance: number,
  maxDistance: number,
): number {
  const node = target.node;
  if (getHitTestConfig(node).outlineOnly) {
    // A slice's band is its own, on both sides of its outline, and no grab
    // allowance widens it: the same exception `nodeHitDistance` makes, through
    // the same statement of it.
    return onNodeOutlineBand(
      node,
      target.worldAffine,
      worldPoint,
      outlineTolerance,
    )
      ? 0
      : Infinity;
  }

  const shape = nodeShapeDistance(
    node,
    target.worldAffine,
    worldPoint,
    maxDistance,
  );
  if (shape !== null) return shape;
  return nodeBoxDistance(node, target.worldAffine, worldPoint);
}

/**
 * Hit-test one already-resolved instance subtree without indexing virtual nodes.
 *
 * `grabTolerance` is the same allowance the canvas gives every other element:
 * a distance to what the layer draws, so a hairline inside an instance is
 * grabbable from exactly where the identical hairline outside one is. The user
 * cannot see the boundary, so it must not be a boundary.
 *
 * NEAREST GRABBABLE WINS, for the reason it does in `hitTestGrab`: once an
 * allowance is granted, two layers can both be within it, and taking whichever
 * is topmost would let a far one beat a near one. Layers are walked topmost
 * first and the smallest distance is kept, so an exact tie (which is every
 * pointer that is actually ON something, at distance 0) still goes to the
 * topmost, and the walk stops there because nothing can beat zero.
 *
 * `lockedLayers` is `hitTest`'s policy, inside the instance: a caller that
 * samples what is drawn (the eyedropper) keeps a locked layer hittable, and a
 * caller that picks a layer to act on passes `'pass-through'`, so a layer the
 * main component locks, and everything inside it, is skipped
 * (`instanceLayersLockedOnCanvas`, the engine's lock rule).
 */
export function findInstanceLayerHit(
  tree: Pick<KeyedResolvedInstanceTree, 'layers'>,
  worldPoint: Point,
  outlineTolerance = 0,
  grabTolerance = 0,
  lockedLayers: 'hit' | 'pass-through' = 'hit',
): { layer: ResolvedSceneTarget; distance: number } | null {
  const locked =
    lockedLayers === 'pass-through'
      ? instanceLayersLockedOnCanvas(tree.layers)
      : undefined;
  let survivesClips: ReturnType<typeof createInstanceClipTest> | undefined;
  let nearest: ResolvedSceneTarget | null = null;
  let nearestDistance = Infinity;
  for (let index = tree.layers.length - 1; index >= 0; index--) {
    const target = tree.layers[index]!;
    const node = target.node;
    if (!node.components.appearance.visible || isInertContainer(node)) continue;
    if (locked?.has(target)) continue;
    if (target.clipAncestor) {
      survivesClips ??= createInstanceClipTest(worldPoint);
      if (!survivesClips(target.clipAncestor)) continue;
    }
    const distance = instanceLayerHitDistance(
      target,
      worldPoint,
      outlineTolerance,
      grabTolerance,
    );
    if (distance > grabTolerance) continue;
    if (distance === 0) return { layer: target, distance };
    if (distance < nearestDistance) {
      nearest = target;
      nearestDistance = distance;
    }
  }
  return nearest && { layer: nearest, distance: nearestDistance };
}

export function hitTestInstanceTree(
  tree: Pick<KeyedResolvedInstanceTree, 'layers'>,
  worldPoint: Point,
  outlineTolerance = 0,
  grabTolerance = 0,
  lockedLayers: 'hit' | 'pass-through' = 'hit',
): ResolvedSceneTarget | null {
  const hit = findInstanceLayerHit(
    tree,
    worldPoint,
    outlineTolerance,
    grabTolerance,
    lockedLayers,
  );
  return hit?.layer ?? null;
}

/** Pointing stays on selected containers; double-click enters their direct child. */
export function resolveInstanceClickTarget(
  tree: KeyedResolvedInstanceTree,
  hit: ResolvedSceneTarget,
  selection: Iterable<SceneTarget>,
): ClickTarget<SceneTarget> {
  const hierarchy = tree.hierarchy;
  const logicalHit = hierarchy.logicalLayer(hit);
  const selected = new Set<ResolvedSceneTarget>();
  const entered = new Set<ResolvedSceneTarget>();
  for (const target of selection) {
    const layer = hierarchy.find(target);
    if (!layer) continue;
    if (layer === logicalHit) return { target: hit.target, childEntry: null };
    selected.add(layer);
    let parent = hierarchy.logicalParentOf(layer);
    while (parent && !entered.has(parent)) {
      entered.add(parent);
      parent = hierarchy.logicalParentOf(parent);
    }
  }
  let current = logicalHit;
  let childEntry: SceneTarget | null = null;
  let parent = hierarchy.logicalParentOf(current);
  while (parent) {
    if (selected.has(parent))
      return { target: parent.target, childEntry: current.target };
    if (entered.has(parent)) return { target: current.target, childEntry };
    childEntry = current.target;
    current = parent;
    parent = hierarchy.logicalParentOf(current);
  }
  return { target: current.target, childEntry };
}
