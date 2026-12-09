import { CORNER_KEYS, type CornerValues } from '@repo/shared';
import type { PathVertex, SubPath } from '../nodes/types';
import { roundContourCorners } from '../geometry/cornerKernel';

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const KAPPA = 0.5522847498;

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

/**
 * What a rectangle's four corners are asked to do. Absent — or all-zero — and
 * the rectangle is the plain four-vertex box it has always been.
 */
export interface RectCorners {
  /** Circular radius per corner. `CORNER_KEYS` order is the clockwise ring. */
  cornerRadii?: CornerValues<number>;
  /** Corner smoothing in `[0, 1]`, applied to every corner alike. */
  cornerSmoothing?: number;
}

/**
 * A rectangle's contour, clockwise from the top-left corner.
 *
 * With corners asked for, the box's four points go through the shared corner
 * kernel — the same construction a polygon's corners get — so a rectangle and a
 * polygon at the same smoothing are rounded the same way, and a radius larger
 * than a corner's share of its edges is reduced to fit rather than drawn past
 * the edge.
 */
export function rectToSubPath(rect: Rect, corners?: RectCorners): SubPath {
  const { x, y, width, height } = rect;
  const points = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];

  const radii = corners?.cornerRadii;
  if (radii === undefined) {
    return {
      vertices: points.map((p) => straightVertex(p.x, p.y)),
      closed: true,
    };
  }
  const ring = CORNER_KEYS.map((corner) => radii[corner]);
  if (!ring.some((radius) => Number.isFinite(radius) && radius > 0)) {
    return {
      vertices: points.map((p) => straightVertex(p.x, p.y)),
      closed: true,
    };
  }

  return {
    vertices: roundContourCorners(points, ring, corners?.cornerSmoothing ?? 0),
    closed: true,
  };
}

export function ellipseToSubPath(rect: Rect): SubPath {
  const { x, y, width, height } = rect;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const rx = width / 2;
  const ry = height / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;

  return {
    vertices: [
      {
        x: cx,
        y: y,
        handleIn: { x: -kx, y: 0 },
        handleOut: { x: kx, y: 0 },
        vertexType: 'mirrored',
      },
      {
        x: x + width,
        y: cy,
        handleIn: { x: 0, y: -ky },
        handleOut: { x: 0, y: ky },
        vertexType: 'mirrored',
      },
      {
        x: cx,
        y: y + height,
        handleIn: { x: kx, y: 0 },
        handleOut: { x: -kx, y: 0 },
        vertexType: 'mirrored',
      },
      {
        x: x,
        y: cy,
        handleIn: { x: 0, y: ky },
        handleOut: { x: 0, y: -ky },
        vertexType: 'mirrored',
      },
    ],
    closed: true,
  };
}

export function lineToSubPath(points: [number, number][]): SubPath {
  return {
    vertices: points.map(([px, py]) => straightVertex(px, py)),
    closed: false,
  };
}
