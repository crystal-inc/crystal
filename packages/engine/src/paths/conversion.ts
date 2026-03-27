import type { PathVertex, SubPath } from '../nodes/types';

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

export function rectToSubPath(rect: Rect): SubPath {
  const { x, y, width, height } = rect;
  return {
    vertices: [
      straightVertex(x, y),
      straightVertex(x + width, y),
      straightVertex(x + width, y + height),
      straightVertex(x, y + height),
    ],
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
      { x: cx, y: y, handleIn: { x: -kx, y: 0 }, handleOut: { x: kx, y: 0 }, vertexType: 'mirrored' },
      { x: x + width, y: cy, handleIn: { x: 0, y: -ky }, handleOut: { x: 0, y: ky }, vertexType: 'mirrored' },
      { x: cx, y: y + height, handleIn: { x: kx, y: 0 }, handleOut: { x: -kx, y: 0 }, vertexType: 'mirrored' },
      { x: x, y: cy, handleIn: { x: 0, y: ky }, handleOut: { x: 0, y: -ky }, vertexType: 'mirrored' },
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

export function arrowToSubPath(points: [number, number][]): SubPath {
  return lineToSubPath(points);
}
