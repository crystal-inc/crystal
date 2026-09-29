import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getWorldTransform } from '../geometry/worldTransform';
import { getGeometryConfig, isInertContainer } from '../nodes/typeConfig';
import type { SnapTarget } from './types';

/** Canonical target geometry and feature eligibility, independent of gesture scope. */
export function getSnapTarget(
  graph: SceneGraphLike,
  id: string,
): SnapTarget | null {
  const node = graph.getNode(id);
  if (!node || isInertContainer(node)) return null;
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
    bounds: {
      x: world.x,
      y: world.y,
      width: node.components.transform.width,
      height: node.components.transform.height,
    },
  };
}
