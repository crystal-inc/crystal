import { union, difference, intersection, xor, type Geom } from 'polyclip-ts';
import type { SubPath, PathVertex } from '../nodes/types';

type Coord = [number, number];
type Ring = Coord[];
type Polygon = Ring[];

/**
 * TODO(boolean-fidelity): every SubPath is currently submitted as a separate
 * polygon, so authored compound-path ring/hole relationships are not preserved
 * on input. Curved segments are also approximated with 16 straight samples and
 * Boolean results therefore contain straight vertices only. Keep this explicit
 * until the Boolean behavior/fidelity audit defines the desired path contract.
 */
function subPathToGeom(subPath: SubPath): Geom {
  const ring = linearizeSubPath(subPath);
  return [[ring]] as unknown as Geom;
}

function linearizeSubPath(subPath: SubPath, samplesPerCurve = 16): Ring {
  const { vertices, closed } = subPath;
  if (vertices.length === 0) return [];

  const ring: Ring = [];
  ring.push([vertices[0]!.x, vertices[0]!.y]);

  for (let i = 1; i < vertices.length; i++) {
    sampleSegment(vertices[i - 1]!, vertices[i]!, samplesPerCurve, ring);
  }

  if (closed && vertices.length > 1) {
    sampleSegment(
      vertices[vertices.length - 1]!,
      vertices[0]!,
      samplesPerCurve,
      ring,
    );
  }

  return ring;
}

function sampleSegment(
  from: PathVertex,
  to: PathVertex,
  samples: number,
  ring: Ring,
): void {
  const hasHandles = from.handleOut !== null || to.handleIn !== null;
  if (!hasHandles) {
    ring.push([to.x, to.y]);
    return;
  }

  const cp1x = from.x + (from.handleOut?.x ?? 0);
  const cp1y = from.y + (from.handleOut?.y ?? 0);
  const cp2x = to.x + (to.handleIn?.x ?? 0);
  const cp2y = to.y + (to.handleIn?.y ?? 0);

  for (let s = 1; s <= samples; s++) {
    const t = s / samples;
    const mt = 1 - t;
    const x =
      mt * mt * mt * from.x +
      3 * mt * mt * t * cp1x +
      3 * mt * t * t * cp2x +
      t * t * t * to.x;
    const y =
      mt * mt * mt * from.y +
      3 * mt * mt * t * cp1y +
      3 * mt * t * t * cp2y +
      t * t * t * to.y;
    ring.push([x, y]);
  }
}

function resultToSubPaths(result: Polygon[][]): SubPath[] {
  const subPaths: SubPath[] = [];
  for (const polygon of result) {
    for (const ring of polygon) {
      if (ring.length < 3) continue;
      const vertices: PathVertex[] = (ring as unknown as Coord[]).map(
        ([x, y]) => ({
          x,
          y,
          handleIn: null,
          handleOut: null,
          vertexType: 'straight' as const,
        }),
      );
      subPaths.push({ vertices, closed: true });
    }
  }
  return subPaths;
}

export function booleanUnion(subPaths: SubPath[]): SubPath[] {
  if (subPaths.length < 2) return subPaths;
  const geoms = subPaths.map(subPathToGeom);
  let result = geoms[0]!;
  for (let i = 1; i < geoms.length; i++) {
    result = union(result, geoms[i]!) as unknown as Geom;
  }
  return resultToSubPaths(result as unknown as Polygon[][]);
}

export function booleanSubtract(base: SubPath, clip: SubPath): SubPath[] {
  const baseGeom = subPathToGeom(base);
  const clipGeom = subPathToGeom(clip);
  const result = difference(baseGeom, clipGeom);
  return resultToSubPaths(result as unknown as Polygon[][]);
}

export function booleanIntersect(subPaths: SubPath[]): SubPath[] {
  if (subPaths.length < 2) return subPaths;
  const geoms = subPaths.map(subPathToGeom);
  let result = geoms[0]!;
  for (let i = 1; i < geoms.length; i++) {
    result = intersection(result, geoms[i]!) as unknown as Geom;
  }
  return resultToSubPaths(result as unknown as Polygon[][]);
}

export function booleanExclude(subPaths: SubPath[]): SubPath[] {
  if (subPaths.length < 2) return subPaths;
  const geoms = subPaths.map(subPathToGeom);
  let result = geoms[0]!;
  for (let i = 1; i < geoms.length; i++) {
    result = xor(result, geoms[i]!) as unknown as Geom;
  }
  return resultToSubPaths(result as unknown as Polygon[][]);
}
