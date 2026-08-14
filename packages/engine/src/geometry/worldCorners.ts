import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  isFiniteAffine,
  mapAffinePoint,
  nodeWorldAffine,
} from './affine';
import { isFinitePoint, type Point } from './types';

/**
 * The four corners of a node's committed local box mapped through its complete
 * ancestor affine, in local top-left, top-right, bottom-right, bottom-left
 * order. Missing or non-finite geometry fails closed with `null`.
 */
export function getNodeWorldCorners(
  graph: SceneGraphLike,
  id: string,
): readonly [Point, Point, Point, Point] | null {
  const node = graph.getNode(id);
  if (!node) return null;

  const { width, height } = node.components.transform;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;

  const world = nodeWorldAffine(graph, id);
  if (!isFiniteAffine(world)) return null;

  const corners = [
    mapAffinePoint(world, { x: 0, y: 0 }),
    mapAffinePoint(world, { x: width, y: 0 }),
    mapAffinePoint(world, { x: width, y: height }),
    mapAffinePoint(world, { x: 0, y: height }),
  ] as const;
  return corners.every(isFinitePoint) ? corners : null;
}
