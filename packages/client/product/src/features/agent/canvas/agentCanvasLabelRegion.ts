import type { Bounds, Point } from '@repo/engine/geometry';
import type { AgentCanvasGeometry } from './agentCanvasGeometry';

/** Caption the largest visible piece of a tool's targets, with stable ties in target order. */
export function agentCanvasLabelRegion(regions: readonly AgentCanvasGeometry[], visible: Bounds): string | null {
  let largest: string | null = null;
  let largestArea = 0;
  for (const region of regions) {
    if (region.width < 120 || region.height < 48) continue;
    let polygon = region.points;
    const edges = [
      { inside: (p: Point) => p.x >= visible.x, intersect: (a: Point, b: Point) => atX(a, b, visible.x) },
      { inside: (p: Point) => p.x <= visible.x + visible.width, intersect: (a: Point, b: Point) => atX(a, b, visible.x + visible.width) },
      { inside: (p: Point) => p.y >= visible.y, intersect: (a: Point, b: Point) => atY(a, b, visible.y) },
      { inside: (p: Point) => p.y <= visible.y + visible.height, intersect: (a: Point, b: Point) => atY(a, b, visible.y + visible.height) },
    ];
    for (const edge of edges) {
      const clipped: Point[] = [];
      for (let index = 0; index < polygon.length; index++) {
        const a = polygon[index]!;
        const b = polygon[(index + 1) % polygon.length]!;
        const aInside = edge.inside(a);
        const bInside = edge.inside(b);
        if (aInside) clipped.push(a);
        if (aInside !== bInside) clipped.push(edge.intersect(a, b));
      }
      polygon = clipped;
    }
    const area = Math.abs(polygon.reduce((sum, point, index) => {
      const next = polygon[(index + 1) % polygon.length]!;
      return sum + point.x * next.y - next.x * point.y;
    }, 0)) / 2;
    if (area > largestArea) { largestArea = area; largest = region.nodeId; }
  }
  return largest;
}
function atX(a: Point, b: Point, x: number): Point { return { x, y: a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x) }; }
function atY(a: Point, b: Point, y: number): Point { return { x: a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y), y }; }
