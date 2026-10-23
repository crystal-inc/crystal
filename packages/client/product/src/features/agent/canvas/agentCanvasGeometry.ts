import {
  contourVerticesFromAffine,
  getNodeWorldCorners,
  mapAffinePoint,
  nodeWorldAffine,
  worldToScreen,
  type Bounds,
  type Point,
  type ViewportState,
  type WorldContourVertex,
} from '@repo/engine/geometry';
import { filterToTopLevel, nodeHitContour, type EffectiveNodeBox, type SceneGraphLike } from '@repo/engine/scene';

/** Canvas-local CSS px; points preserve the complete affine box for culling and outlines. */
export interface AgentCanvasGeometry {
  readonly nodeId: string;
  readonly points: readonly Point[];
  readonly path?: string;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
export interface AgentCanvasWorldGeometry {
  readonly nodeId: string;
  readonly points: readonly Point[];
  readonly contour?: {
    readonly vertices: readonly WorldContourVertex[];
    readonly closed: readonly boolean[];
  };
}
const MAX_CONTOUR_VERTICES = 4096;

/** World geometry is independent of the camera and can survive a removal until its owner expires. */
export function readAgentCanvasWorldGeometry(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
  effectiveBox?: (nodeId: string) => EffectiveNodeBox | null,
): readonly AgentCanvasWorldGeometry[] {
  const result: AgentCanvasWorldGeometry[] = [];
  for (const nodeId of filterToTopLevel(graph, nodeIds)) {
    const concrete = graph.getNode(nodeId);
    if (!concrete || !hasVisibleAncestry(graph, nodeId)) continue;
    const box = effectiveBox?.(nodeId);
    const node = box?.node ?? concrete;
    const { width, height } = node.components.transform;
    if (width < 0 || height < 0 || (width === 0 && height === 0)) continue;
    const affine = box?.worldAffine ?? nodeWorldAffine(graph, nodeId);
    const points = box ? [
      { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
    ].map((point) => mapAffinePoint(affine, point)) : getNodeWorldCorners(graph, nodeId);
    if (!points || !points.every(finitePoint)) continue;
    // Instance roots use the exact effective box supplied by hover/hit testing.
    const hit = box ? null : nodeHitContour(node);
    const count = hit?.subPaths.reduce((total, path) => total + path.vertices.length, 0) ?? 0;
    const vertices = hit && count <= MAX_CONTOUR_VERTICES ? contourVerticesFromAffine(hit.subPaths, affine) : null;
    const isBox = vertices?.length === 4 && vertices.every((vertex, index) => !vertex.handleIn && !vertex.handleOut && vertex.anchor.x === points[index]!.x && vertex.anchor.y === points[index]!.y);
    const contour = vertices && !isBox && vertices.every((vertex) => finitePoint(vertex.anchor) && (!vertex.handleIn || finitePoint(vertex.handleIn)) && (!vertex.handleOut || finitePoint(vertex.handleOut)))
      ? { vertices, closed: hit!.subPaths.map((path) => path.closed) } : undefined;
    result.push({ nodeId, points, ...(contour ? { contour } : {}) });
  }
  return result;
}

export function projectAgentCanvasGeometry(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
  viewport: ViewportState,
  visibleRect?: Bounds,
  effectiveBox?: (nodeId: string) => EffectiveNodeBox | null,
): readonly AgentCanvasGeometry[] {
  return readAgentCanvasWorldGeometry(graph, nodeIds, effectiveBox).flatMap((world) => {
    const geometry = projectAgentCanvasWorldGeometry(world, viewport, visibleRect);
    return geometry ? [geometry] : [];
  });
}

/** Shared projection for live nodes and short-lived authoritative removal anchors. */
export function projectAgentCanvasWorldCorners(
  nodeId: string,
  corners: readonly Point[],
  viewport: ViewportState,
  visibleRect?: Bounds,
): AgentCanvasGeometry | null {
  return projectAgentCanvasWorldGeometry({ nodeId, points: corners }, viewport, visibleRect);
}

export function projectAgentCanvasWorldGeometry(
  world: AgentCanvasWorldGeometry,
  viewport: ViewportState,
  visibleRect?: Bounds,
): AgentCanvasGeometry | null {
  if (world.points.length !== 4 || !isValidProjection(viewport, visibleRect)) return null;
  const projected = world.points.map((point) => worldToScreen(point, viewport));
  if (!projected.every(finitePoint)) return null;
  const points = withScreenThickness(projected);
  if (!points) return null;
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  const width = Math.max(...points.map((point) => point.x)) - left;
  const height = Math.max(...points.map((point) => point.y)) - top;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  const path = world.contour ? contourPath(world.contour, viewport) : undefined;
  const geometry = { nodeId: world.nodeId, points, left, top, width, height, ...(path ? { path } : {}) };
  return visibleRect && !intersectsVisibleRect(geometry, visibleRect) ? null : geometry;
}

const finitePoint = (point: Point): boolean => Number.isFinite(point.x) && Number.isFinite(point.y);

/** A collapsed line gets a two CSS-pixel outline at every zoom, including rotated lines. */
function withScreenThickness(points: readonly Point[]): readonly Point[] | null {
  const area = points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length]!;
    return sum + point.x * next.y - next.x * point.y;
  }, 0);
  if (Math.abs(area) > 1e-6) return points;
  let start = points[0]!;
  let end = start;
  let length = 0;
  for (const from of points) for (const to of points) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance > length) { start = from; end = to; length = distance; }
  }
  if (!(length > 0) || !Number.isFinite(length)) return null;
  const normal = { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
  return [
    { x: start.x - normal.x, y: start.y - normal.y },
    { x: end.x - normal.x, y: end.y - normal.y },
    { x: end.x + normal.x, y: end.y + normal.y },
    { x: start.x + normal.x, y: start.y + normal.y },
  ];
}

function contourPath(contour: NonNullable<AgentCanvasWorldGeometry['contour']>, viewport: ViewportState): string {
  const rings: WorldContourVertex[][] = [];
  for (const vertex of contour.vertices) {
    if (vertex.startsSubPath) rings.push([]);
    rings.at(-1)?.push(vertex);
  }
  const xy = (point: Point): string => { const screen = worldToScreen(point, viewport); return `${screen.x},${screen.y}`; };
  return rings.map((ring, index) => {
    const first = ring[0];
    if (!first) return '';
    let path = `M${xy(first.anchor)}`;
    const segment = (from: WorldContourVertex, to: WorldContourVertex): string => from.handleOut || to.handleIn
      ? `C${xy(from.handleOut ?? from.anchor)} ${xy(to.handleIn ?? to.anchor)} ${xy(to.anchor)}` : `L${xy(to.anchor)}`;
    for (let n = 1; n < ring.length; n++) path += segment(ring[n - 1]!, ring[n]!);
    if (contour.closed[index]) path += segment(ring.at(-1)!, first) + 'Z';
    return path;
  }).join(' ');
}

function isValidProjection(viewport: ViewportState, rect?: Bounds): boolean {
  return Number.isFinite(viewport.x) && Number.isFinite(viewport.y) &&
    Number.isFinite(viewport.scale) && viewport.scale > 0 && (!rect || (
      Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
      Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
      rect.width > 0 && rect.height > 0
    ));
}

/** Missing ancestry and corrupt parent cycles cannot produce a visible outline. */
function hasVisibleAncestry(graph: SceneGraphLike, nodeId: string): boolean {
  const visited = new Set<string>();
  let id: string | null = nodeId;
  while (id !== null) {
    if (visited.has(id)) return false;
    visited.add(id);
    const node = graph.getNode(id);
    if (!node || !node.components.appearance.visible || node.components.appearance.opacity <= 0) return false;
    id = node.parentId;
  }
  return true;
}

/** Separating axes preserve intersection when no affine box corner lies on screen. */
function intersectsVisibleRect(geometry: AgentCanvasGeometry, rect: Bounds): boolean {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  if (geometry.left + geometry.width <= rect.x || geometry.left >= right || geometry.top + geometry.height <= rect.y || geometry.top >= bottom) return false;
  const { points } = geometry;
  for (let index = 0; index < points.length; index++) {
    const start = points[index]!;
    const end = points[(index + 1) % points.length]!;
    const axisX = start.y - end.y;
    const axisY = end.x - start.x;
    if (axisX === 0 && axisY === 0) continue;
    let min = Infinity;
    let max = -Infinity;
    for (const point of points) {
      const projection = point.x * axisX + point.y * axisY;
      min = Math.min(min, projection); max = Math.max(max, projection);
    }
    const rectMin = axisX * (axisX < 0 ? right : rect.x) + axisY * (axisY < 0 ? bottom : rect.y);
    const rectMax = axisX * (axisX < 0 ? rect.x : right) + axisY * (axisY < 0 ? rect.y : bottom);
    if (max <= rectMin || min >= rectMax) return false;
  }
  return true;
}
