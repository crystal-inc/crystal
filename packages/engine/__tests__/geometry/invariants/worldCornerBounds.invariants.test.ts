import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { describe, expect } from 'vitest';
import {
  mapAffineBoxBounds,
  mapAffinePoint,
} from '../../../src/geometry/affine';
import { boundsFromPoints } from '../../../src/geometry/transform';
import { isFinitePoint } from '../../../src/geometry/types';

const extremes = [
  0,
  -0,
  Number.MIN_VALUE,
  -Number.MIN_VALUE,
  1e-13,
  -1e-13,
  1e-12,
  -1e-12,
  Number.MAX_VALUE,
  -Number.MAX_VALUE,
  Infinity,
  -Infinity,
  NaN,
];
const cell = fc.oneof(fc.double(), fc.constantFrom(...extremes));
const affine = fc.record({
  a: cell,
  b: cell,
  c: cell,
  d: cell,
  tx: cell,
  ty: cell,
});

describe('scalar corner bounds', () => {
  it.prop([affine, cell, cell], { seed: 20261002, numRuns: 2000 })(
    'matches the normalized four-corner definition exactly',
    (matrix, width, height) => {
      const points = [
        mapAffinePoint(matrix, { x: 0, y: 0 }),
        mapAffinePoint(matrix, { x: width, y: 0 }),
        mapAffinePoint(matrix, { x: width, y: height }),
        mapAffinePoint(matrix, { x: 0, y: height }),
      ];
      const expected = points.every(isFinitePoint)
        ? boundsFromPoints(points)
        : null;
      const actual = mapAffineBoxBounds(matrix, width, height);
      if (expected === null) expect(actual).toBeNull();
      else {
        expect(actual).not.toBeNull();
        for (const key of ['x', 'y', 'width', 'height'] as const)
          expect(Object.is(actual![key], expected[key]), key).toBe(true);
      }
    },
  );
});
