import type { PathVertex, SubPath, BaseNode } from '../nodes/types';
import { expandCornerValue, uniformValueOrNull } from '@repo/shared';
import { hasComponent } from '../nodes/guards';
import { getGeometryConfig } from '../nodes/typeConfig';
import { buildRadialContour } from '../geometry/radialShape';
import {
  rectToSubPath,
  ellipseToSubPath,
  lineToSubPath,
  type RectCorners,
} from './conversion';

export interface PathBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Compute bounding box of vertices including control handles */
export function computeVertexBounds(
  vertices: readonly PathVertex[],
): PathBounds {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const v of vertices) {
    minX = Math.min(minX, v.x);
    minY = Math.min(minY, v.y);
    maxX = Math.max(maxX, v.x);
    maxY = Math.max(maxY, v.y);
    if (v.handleIn) {
      minX = Math.min(minX, v.x + v.handleIn.x);
      minY = Math.min(minY, v.y + v.handleIn.y);
      maxX = Math.max(maxX, v.x + v.handleIn.x);
      maxY = Math.max(maxY, v.y + v.handleIn.y);
    }
    if (v.handleOut) {
      minX = Math.min(minX, v.x + v.handleOut.x);
      minY = Math.min(minY, v.y + v.handleOut.y);
      maxX = Math.max(maxX, v.x + v.handleOut.x);
      maxY = Math.max(maxY, v.y + v.handleOut.y);
    }
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Bounding box of multiple subPaths, including bezier handle endpoints.
 *
 * Per the De Casteljau property a cubic curve stays inside the convex hull
 * of its control polygon, so anchor + handle endpoints together form a
 * guaranteed upper bound on the actual curve extent. Anchor-only bounds
 * UNDER-estimate when handles fan out past anchors (e.g. a circle drawn
 * with anchors at top/bottom and horizontal handles) — that breaks
 * downstream callers that compute element-relative coords from these
 * bounds (objectBoundingBox gradient mapping, fill-rule topology probes).
 *
 * Polypaths produced by boolean ops (`polyclip-ts`) carry no handles, so
 * the handle-aware path collapses to vertex-only for them — same result,
 * no behavioural change for that caller.
 */
export function computeSubPathsBounds(
  subPaths: readonly SubPath[],
): PathBounds {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const sp of subPaths) {
    for (const v of sp.vertices) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
      if (v.handleIn) {
        minX = Math.min(minX, v.x + v.handleIn.x);
        minY = Math.min(minY, v.y + v.handleIn.y);
        maxX = Math.max(maxX, v.x + v.handleIn.x);
        maxY = Math.max(maxY, v.y + v.handleIn.y);
      }
      if (v.handleOut) {
        minX = Math.min(minX, v.x + v.handleOut.x);
        minY = Math.min(minY, v.y + v.handleOut.y);
        maxX = Math.max(maxX, v.x + v.handleOut.x);
        maxY = Math.max(maxY, v.y + v.handleOut.y);
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

/** Create normalized copies of vertices offset by bounds origin. Handles stay relative. */
export function normalizeVertices(
  vertices: readonly PathVertex[],
  bounds: PathBounds,
): PathVertex[] {
  return vertices.map((v) => ({
    x: v.x - bounds.minX,
    y: v.y - bounds.minY,
    handleIn: v.handleIn ? { ...v.handleIn } : null,
    handleOut: v.handleOut ? { ...v.handleOut } : null,
    vertexType: v.vertexType,
  }));
}

/** Normalize subPaths in place by shifting all vertex positions by bounds origin */
export function normalizeSubPaths(
  subPaths: SubPath[],
  bounds: PathBounds,
): void {
  for (const sp of subPaths) {
    for (const v of sp.vertices) {
      v.x -= bounds.minX;
      v.y -= bounds.minY;
    }
  }
}

/** Extract SubPaths from any node type (path, rect, ellipse, line, arrow) */
export function nodeToSubPaths(node: BaseNode): SubPath[] {
  const t = node.components.transform;
  const rect = { x: 0, y: 0, width: t.width, height: t.height };
  switch (getGeometryConfig(node).primitive) {
    case 'rect':
      return [rectToSubPath(rect, rectCorners(node))];
    case 'ellipse':
      return [ellipseToSubPath(rect)];
    case 'polyline':
      return hasComponent(node, 'points')
        ? [lineToSubPath(node.components.points.points)]
        : [];
    case 'path':
      return hasComponent(node, 'path') ? node.components.path.subPaths : [];
    case 'radial':
      return radialNodeToSubPaths(node, rect.width, rect.height);
    case 'none':
      return [];
  }
}

/** The corner radius and smoothing a rect-primitive node wants for its own
 *  outline. Absent components mean sharp corners, which is what the box was
 *  before this conversion knew about corners at all. */
function rectCorners(node: BaseNode): RectCorners {
  return {
    ...(hasComponent(node, 'cornerRadius')
      ? {
          cornerRadii: expandCornerValue(
            node.components.cornerRadius.cornerRadius,
          ),
        }
      : {}),
    ...(hasComponent(node, 'cornerSmoothing')
      ? { cornerSmoothing: node.components.cornerSmoothing.cornerSmoothing }
      : {}),
  };
}

/** Derive a polygon / star contour from the node's `radialShape` params via the
 *  kernel. Per-corner radii are unsupported for radial geometry, so they fail
 *  explicitly by producing no contour. Returns `[]` when params are absent/invalid. */
function radialNodeToSubPaths(
  node: BaseNode,
  width: number,
  height: number,
): SubPath[] {
  if (!hasComponent(node, 'radialShape')) return [];
  const radius = hasComponent(node, 'cornerRadius')
    ? node.components.cornerRadius.cornerRadius
    : undefined;
  const cornerRadius = radius ? uniformValueOrNull(radius) : 0;
  if (cornerRadius === null) return [];
  const cornerSmoothing = hasComponent(node, 'cornerSmoothing')
    ? node.components.cornerSmoothing.cornerSmoothing
    : 0;
  const contour = buildRadialContour({
    pointCount: node.components.radialShape.pointCount,
    innerRatio: node.components.radialShape.innerRatio,
    width,
    height,
    cornerRadius,
    cornerSmoothing,
  });
  return contour ? [contour] : [];
}
