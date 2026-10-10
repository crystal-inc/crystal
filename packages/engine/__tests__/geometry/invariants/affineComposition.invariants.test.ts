import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { TransformComponent } from '../../../src/nodes/types';
import {
  concatAffine,
  transformAffine,
  translateAffine,
  type Affine2D,
} from '../../../src/geometry/affine';

/** Independent compositional definition: centre, rotate/skew, reflect, uncentre.
 * Keeps floating-point association/normalization part of the geometry contract. */
function composedTransform(t: TransformComponent): Affine2D {
  const radians = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const skew = ((t.skew ?? 0) * Math.PI) / 180;
  const cx = t.width / 2;
  const cy = t.height / 2;
  return concatAffine(
    concatAffine(
      concatAffine(translateAffine(t.x + cx, t.y + cy), {
        a: cos,
        b: sin,
        c: -sin * Math.cos(skew) + cos * Math.sin(skew),
        d: cos * Math.cos(skew) + sin * Math.sin(skew),
        tx: 0,
        ty: 0,
      }),
      { a: t.flipHorizontal ? -1 : 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
    ),
    translateAffine(-cx, -cy),
  );
}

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
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  Number.NaN,
];
const cell = fc.oneof(fc.double(), fc.constantFrom(...extremes));
const transform = fc.record({
  x: cell,
  y: cell,
  width: cell,
  height: cell,
  rotation: cell,
  skew: fc.option(cell, { nil: undefined }),
  flipHorizontal: fc.option(fc.boolean(), { nil: undefined }),
});

function expectSameCells(t: TransformComponent): void {
  const actual = transformAffine(t);
  const expected = composedTransform(t);
  for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
    expect(Object.is(actual[key], expected[key]), key).toBe(true);
  }
}

describe('transform affine composition', () => {
  it('preserves every cell exactly, including signed zero and non-finite input', () => {
    fc.assert(fc.property(transform, expectSameCells), {
      seed: 20261002,
      numRuns: 1000,
    });
  });

  it('preserves the zero threshold and overflow for each input independently', () => {
    const base = {
      x: 0.137,
      y: -0.223,
      width: 97,
      height: 43,
      rotation: 37,
      skew: 11,
    };
    for (const key of [
      'x',
      'y',
      'width',
      'height',
      'rotation',
      'skew',
    ] as const) {
      for (const value of extremes) {
        for (const flipHorizontal of [false, true]) {
          expectSameCells({ ...base, [key]: value, flipHorizontal });
        }
      }
    }
  });
});
