import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getWorldTransform } from '../geometry/worldTransform';
import { getNodeWorldCornerBounds } from '../geometry/worldCorners';
import { getGeometryConfig, isInertContainer } from '../nodes/typeConfig';
import type { SnapTarget } from './types';

/**
 * Canonical target geometry and feature eligibility, independent of gesture
 * scope. A target is the box the layer is DRAWN in: the world AABB of its
 * corners through the complete affine, so a turned or scaled layer offers the
 * edges the user sees rather than those of its unturned box.
 *
 * A layer that is not drawn offers nothing to snap to: one hidden itself or
 * inside a hidden ancestor answers `null`, as an inert container does, so
 * alignment guides and equal-gap marks never measure to an invisible layer.
 */
export function getSnapTarget(
  graph: SceneGraphLike,
  id: string,
): SnapTarget | null {
  const node = graph.getNode(id);
  if (!node || isInertContainer(node) || !node.components.appearance.visible)
    return null;
  for (
    let parent = graph.getParent(id);
    parent;
    parent = graph.getParent(parent.id)
  )
    if (!parent.components.appearance.visible) return null;
  const world = getWorldTransform(graph, id);
  const isFrame =
    getGeometryConfig(node).snapFrameCorners &&
    !node.components.children?.flexLayout &&
    world.rotation === 0 &&
    world.skew === 0 &&
    Math.abs(world.scaleX) === 1 &&
    Math.abs(world.scaleY) === 1;
  return {
    id,
    kind: isFrame ? 'frame' : 'object',
    bounds: getNodeWorldCornerBounds(graph, id) ?? {
      x: world.x,
      y: world.y,
      width: node.components.transform.width,
      height: node.components.transform.height,
    },
  };
}
