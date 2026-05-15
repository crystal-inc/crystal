import type { PathVertex, SubPath, BaseNode } from '../nodes/types';
import { hasComponent } from '../nodes/guards';
import { getGeometryConfig } from '../nodes/typeConfig';
import { rectToSubPath, ellipseToSubPath, lineToSubPath } from './conversion';

export interface PathBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Compute bounding box of vertices including control handles */
export function computeVertexBounds(vertices: readonly PathVertex[]): PathBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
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

/** Compute bounding box of multiple subPaths (vertices only, no handles) */
export function computeSubPathsBounds(subPaths: readonly SubPath[]): PathBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sp of subPaths) {
    for (const v of sp.vertices) {
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
    }
  }
  return { minX, minY, maxX, maxY };
}

/** Create normalized copies of vertices offset by bounds origin. Handles stay relative. */
export function normalizeVertices(vertices: readonly PathVertex[], bounds: PathBounds): PathVertex[] {
  return vertices.map((v) => ({
    x: v.x - bounds.minX,
    y: v.y - bounds.minY,
    handleIn: v.handleIn ? { ...v.handleIn } : null,
    handleOut: v.handleOut ? { ...v.handleOut } : null,
    vertexType: v.vertexType,
  }));
}

/** Normalize subPaths in place by shifting all vertex positions by bounds origin */
export function normalizeSubPaths(subPaths: SubPath[], bounds: PathBounds): void {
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
    case 'rect':     return [rectToSubPath(rect)];
    case 'ellipse':  return [ellipseToSubPath(rect)];
    case 'polyline': return hasComponent(node, 'points') ? [lineToSubPath(node.components.points.points)] : [];
    case 'path':     return hasComponent(node, 'path') ? node.components.path.subPaths : [];
    case 'none':     return [];
  }
}
