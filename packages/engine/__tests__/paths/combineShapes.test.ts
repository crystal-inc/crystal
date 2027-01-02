import { expect, it } from 'vitest';
import { combineShapes } from '../../src/paths';
import type { PathComponent, SubPath } from '../../src/nodes/types';

const outline = (...corners: [number, number][]): SubPath => ({
  vertices: corners.map(([x, y]) => ({
    x,
    y,
    handleIn: null,
    handleOut: null,
    vertexType: 'straight',
  })),
  closed: true,
});
/** A square's outline, drawn one way round or the other. */
const square = (x: number, side: number, reversed = false): SubPath => {
  const corners: [number, number][] = [
    [x, x],
    [x + side, x],
    [x + side, x + side],
    [x, x + side],
  ];
  return outline(...(reversed ? corners.reverse() : corners));
};
const shape = (
  subPaths: SubPath[],
  fillRule: PathComponent['fillRule'] = 'nonzero',
): PathComponent => ({ subPaths, fillRule });
/** Where each outline of the result starts and ends, from left to right. */
const spans = ({ subPaths }: PathComponent) =>
  subPaths
    .map(({ vertices }) => {
      const xs = vertices.map(({ x }) => x);
      return [Math.min(...xs), Math.max(...xs)];
    })
    .sort(([a], [b]) => a! - b!);

const RING = [square(0, 10), square(2, 6, true)];
const everything = shape([square(-5, 30)]);

it.each([
  ['evenodd', shape([square(0, 10), square(2, 6)], 'evenodd')],
  ['nonzero', shape(RING)],
])('keeps the hole of a ring under %s', (_, ring) => {
  expect(spans(combineShapes([ring, everything], 'intersect'))).toEqual([
    [0, 10],
    [2, 8],
  ]);
  expect(spans(combineShapes([ring, shape([square(4, 2)])], 'union'))).toEqual([
    [0, 10],
    [2, 8],
    [4, 6],
  ]);
});

it('takes the separate parts of a shape as one', () => {
  const islands = shape([square(0, 4), square(6, 4)]);
  expect(spans(combineShapes([islands, everything], 'intersect'))).toEqual([
    [0, 4],
    [6, 10],
  ]);
  expect(spans(combineShapes([everything, islands], 'subtract'))).toEqual([
    [-5, 25],
    [0, 4],
    [6, 10],
  ]);
});

it('adds up overlapping outlines drawn the same way', () => {
  const overlapping = shape([square(0, 6), square(4, 6)]);
  expect(spans(combineShapes([overlapping, everything], 'intersect'))).toEqual([
    [0, 10],
  ]);
});

it('leaves a single shape as it is, and nothing as nothing', () => {
  const ring = shape(RING);
  expect(combineShapes([ring], 'subtract')).toBe(ring);
  expect(combineShapes([], 'union').subPaths).toEqual([]);
  expect(combineShapes([shape([]), ring], 'subtract').subPaths).toEqual([]);
});

it('combines shapes whose edges all but touch', () => {
  const shapes = [
    shape([outline([12, 0], [9, 1], [5, 13])]),
    shape([outline([8, 11], [0, 9], [7, 7])]),
  ];
  expect(spans(combineShapes(shapes, 'union'))).toEqual([[0, 12]]);
});
