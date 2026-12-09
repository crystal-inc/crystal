import type { PathVertex } from '../nodes/types';

/**
 * Ramer-Douglas-Peucker line simplification.
 */
export function simplifyPath(
  points: [number, number][],
  tolerance: number,
): [number, number][] {
  if (points.length <= 2) return [...points];
  if (tolerance === 0) return [...points];

  const first = points[0]!;
  const last = points[points.length - 1]!;

  let maxDist = 0;
  let maxIndex = 0;

  for (let i = 1; i < points.length - 1; i++) {
    const dist = perpendicularDistance(points[i]!, first, last);
    if (dist > maxDist) {
      maxDist = dist;
      maxIndex = i;
    }
  }

  if (maxDist > tolerance) {
    const left = simplifyPath(points.slice(0, maxIndex + 1), tolerance);
    const right = simplifyPath(points.slice(maxIndex), tolerance);
    return [...left.slice(0, -1), ...right];
  }

  return [first, last];
}

function perpendicularDistance(
  point: [number, number],
  lineStart: [number, number],
  lineEnd: [number, number],
): number {
  const dx = lineEnd[0] - lineStart[0];
  const dy = lineEnd[1] - lineStart[1];
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    const ex = point[0] - lineStart[0];
    const ey = point[1] - lineStart[1];
    return Math.sqrt(ex * ex + ey * ey);
  }

  const num = Math.abs(
    dy * point[0] -
      dx * point[1] +
      lineEnd[0] * lineStart[1] -
      lineEnd[1] * lineStart[0],
  );
  return num / Math.sqrt(lenSq);
}

/**
 * Convert simplified points to PathVertex array with bezier handles.
 * Uses Catmull-Rom to bezier conversion for smooth curves.
 */
export function fitCurve(points: [number, number][]): PathVertex[] {
  if (points.length === 0) return [];
  if (points.length === 1) {
    return [
      {
        x: points[0]![0],
        y: points[0]![1],
        handleIn: null,
        handleOut: null,
        vertexType: 'straight',
      },
    ];
  }
  if (points.length === 2) {
    return points.map(([x, y]) => ({
      x,
      y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight' as const,
    }));
  }

  const vertices: PathVertex[] = [];

  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i]!;

    if (i === 0 || i === points.length - 1) {
      vertices.push({
        x,
        y,
        handleIn: null,
        handleOut: null,
        vertexType: 'straight',
      });
    } else {
      const prev = points[i - 1]!;
      const next = points[i + 1]!;

      const cross =
        (next[0] - prev[0]) * (y - prev[1]) -
        (next[1] - prev[1]) * (x - prev[0]);
      if (Math.abs(cross) < 0.01) {
        vertices.push({
          x,
          y,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight',
        });
        continue;
      }

      const handleLen = 1 / 6;
      const dx = next[0] - prev[0];
      const dy = next[1] - prev[1];

      vertices.push({
        x,
        y,
        handleIn: { x: -dx * handleLen, y: -dy * handleLen },
        handleOut: { x: dx * handleLen, y: dy * handleLen },
        vertexType: 'mirrored',
      });
    }
  }

  return vertices;
}

/**
 * Maps smoothing percentage (0-100) to RDP tolerance.
 */
export function smoothingToTolerance(smoothing: number): number {
  const clamped = Math.max(0, Math.min(100, smoothing));
  return 0.5 + (clamped / 100) * 49.5;
}
