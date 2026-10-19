import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  isFiniteAffine,
  mapAffineBoxBounds,
  mapAffinePoint,
  nodeWorldAffine,
  type Affine2D,
  type AffineBoxEnvelope,
} from './affine';
import { isFinitePoint, type Bounds, type Point } from './types';

type WorldCorners = readonly [Point, Point, Point, Point];

/** One authoritative read/validation path for both geometric projections. */
function projectNodeWorldBox<T>(
  graph: SceneGraphLike,
  id: string,
  project: (
    world: Affine2D,
    width: number,
    height: number,
    envelope?: AffineBoxEnvelope,
  ) => T | null,
  envelope?: AffineBoxEnvelope,
): T | null {
  const node = graph.getNode(id);
  if (!node) return null;
  const { width, height } = node.components.transform;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const world = nodeWorldAffine(graph, id);
  if (!isFiniteAffine(world)) return null;
  return project(world, width, height, envelope);
}

function mapWorldCorners(
  world: Affine2D,
  width: number,
  height: number,
): WorldCorners | null {
  const corners = [
    mapAffinePoint(world, { x: 0, y: 0 }),
    mapAffinePoint(world, { x: width, y: 0 }),
    mapAffinePoint(world, { x: width, y: height }),
    mapAffinePoint(world, { x: 0, y: height }),
  ] as const;
  return corners.every(isFinitePoint) ? corners : null;
}

/** The local top-left, top-right, bottom-right and bottom-left corners through
 * the complete ancestor affine. Missing/non-finite geometry returns null. */
export function getNodeWorldCorners(
  graph: SceneGraphLike,
  id: string,
): WorldCorners | null {
  return projectNodeWorldBox(graph, id, mapWorldCorners);
}

/** The identical corner envelope without materializing intermediate points. */
export function getNodeWorldCornerBounds(
  graph: SceneGraphLike,
  id: string,
  envelope?: AffineBoxEnvelope,
): Bounds | null {
  return projectNodeWorldBox(graph, id, mapAffineBoxBounds, envelope);
}
