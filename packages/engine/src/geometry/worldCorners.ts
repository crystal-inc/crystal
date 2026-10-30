import type { SideValues } from '@repo/shared';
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
function projectNodeWorldBox<T, Extra>(
  graph: SceneGraphLike,
  id: string,
  project: (
    world: Affine2D,
    width: number,
    height: number,
    extra?: Extra,
  ) => T | null,
  extra?: Extra,
): T | null {
  const node = graph.getNode(id);
  if (!node) return null;
  const { width, height } = node.components.transform;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const world = nodeWorldAffine(graph, id);
  if (!isFiniteAffine(world)) return null;
  return project(world, width, height, extra);
}

/** Project a placed box, including optional local stroke outsets, without rebuilding its affine. */
export function mapWorldBoxCorners(
  world: Affine2D,
  width: number,
  height: number,
  outset?: SideValues<number>,
): WorldCorners | null {
  const left = -(outset?.left ?? 0);
  const top = -(outset?.top ?? 0);
  const right = width + (outset?.right ?? 0);
  const bottom = height + (outset?.bottom ?? 0);
  const corners = [
    mapAffinePoint(world, { x: left, y: top }),
    mapAffinePoint(world, { x: right, y: top }),
    mapAffinePoint(world, { x: right, y: bottom }),
    mapAffinePoint(world, { x: left, y: bottom }),
  ] as const;
  return corners.every(isFinitePoint) ? corners : null;
}

/** The local top-left, top-right, bottom-right and bottom-left corners through
 * the complete ancestor affine. Optional per-side local outsets include strokes;
 * missing/non-finite geometry returns null. */
export function getNodeWorldCorners(
  graph: SceneGraphLike,
  id: string,
  outset?: SideValues<number>,
): WorldCorners | null {
  return projectNodeWorldBox(graph, id, mapWorldBoxCorners, outset);
}

/** The identical corner envelope without materializing intermediate points. */
export function getNodeWorldCornerBounds(
  graph: SceneGraphLike,
  id: string,
  envelope?: AffineBoxEnvelope,
): Bounds | null {
  return projectNodeWorldBox(graph, id, mapAffineBoxBounds, envelope);
}
