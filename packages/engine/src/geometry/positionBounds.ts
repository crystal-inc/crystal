import { hasComponent, type BaseNode } from '../nodes';
import { getGeometryConfig } from '../nodes/typeConfig';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  type Affine2D,
} from './affine';
import { boundsFromPoints } from './transform';
import type { Bounds, Point } from './types';

/**
 * The authored local geometry used to describe a node's position.
 * Polyline nodes are positioned by their actual points; box-like nodes use
 * their four local corners.
 */
function localPositionPoints(node: BaseNode): Point[] {
  if (
    getGeometryConfig(node).primitive === 'polyline' &&
    hasComponent(node, 'points')
  ) {
    return node.components.points.points.map(([x, y]) => ({ x, y }));
  }

  const { width, height } = node.components.transform;
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

function getPositionBounds(node: BaseNode, affine: Affine2D): Bounds {
  return boundsFromPoints(
    localPositionPoints(node).map((point) => mapAffinePoint(affine, point)),
  );
}

/**
 * Position bounds in the node's parent coordinate system.
 *
 * Linear/polyline nodes use transformed endpoints, so their nominal 1-unit
 * box thickness never shifts the X/Y shown in the properties panel. Other
 * nodes use their transformed rectangular box.
 */
export function getNodePositionBoundsInParent(node: BaseNode): Bounds {
  return getPositionBounds(node, nodeLocalAffine(node));
}

/** Position bounds in world coordinates, including every ancestor transform. */
export function getNodePositionBoundsInWorld(
  graph: SceneGraphLike,
  id: string,
): Bounds {
  const node = graph.getNode(id);
  if (!node) return { x: 0, y: 0, width: 0, height: 0 };
  return getPositionBounds(node, nodeWorldAffine(graph, id));
}

/**
 * World-space union used when a multi-selection's X/Y is edited.
 * Each member contributes its position geometry rather than an assumed box.
 */
export function computeCombinedPositionBounds(
  graph: SceneGraphLike,
  ids: ReadonlySet<string>,
): Bounds {
  const points: Point[] = [];
  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    const bounds = getPositionBounds(node, nodeWorldAffine(graph, id));
    points.push(
      { x: bounds.x, y: bounds.y },
      { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    );
  }
  return boundsFromPoints(points);
}
