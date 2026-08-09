import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  affineBoxCenter,
  affineBoxTransform,
  getRotatedCornersWorld,
  isFiniteAffineBox,
  mapAffinePoint,
  type AffineBox,
  type Point,
} from '../../src/geometry';

function arbFiniteAffineBox(): fc.Arbitrary<AffineBox> {
  return fc.record({
    x: fc.integer({ min: -10_000, max: 10_000 }),
    y: fc.integer({ min: -10_000, max: 10_000 }),
    width: fc.integer({ min: 0, max: 4_000 }),
    height: fc.integer({ min: 0, max: 4_000 }),
    rotation: fc.integer({ min: -179, max: 179 }),
    skew: fc.integer({ min: -70, max: 70 }),
  });
}

function expectPointsClose(
  got: readonly Point[],
  want: readonly Point[],
  digits: number,
): void {
  expect(got).toHaveLength(want.length);
  for (let index = 0; index < got.length; index += 1) {
    expect(got[index]!.x).toBeCloseTo(want[index]!.x, digits);
    expect(got[index]!.y).toBeCloseTo(want[index]!.y, digits);
  }
}

describe('affineBox', () => {
  it.each([
    'x',
    'y',
    'width',
    'height',
    'rotation',
    'skew',
  ] as const)('rejects a box whose %s cell is non-finite', (field) => {
    const box: AffineBox = {
      x: 10,
      y: 20,
      width: 30,
      height: 40,
      rotation: 17,
      skew: -11,
      [field]: Number.POSITIVE_INFINITY,
    };

    expect(isFiniteAffineBox(box)).toBe(false);
  });

  it('accepts finite zero-size and mirrored-dimension boxes', () => {
    expect(isFiniteAffineBox({
      x: 10,
      y: 20,
      width: 0,
      height: -40,
      rotation: 17,
      skew: -11,
    })).toBe(true);
  });

  it('maps the local half-size point to the affine box centre', () => {
    const box: AffineBox = {
      x: 41,
      y: -17,
      width: 123,
      height: 57,
      rotation: 31,
      skew: -19,
    };

    expect(affineBoxCenter(box)).toEqual(
      mapAffinePoint(affineBoxTransform(box), { x: box.width / 2, y: box.height / 2 }),
    );
  });

  it('property: box transform maps all local corners to the canonical corners', () => {
    fc.assert(
      fc.property(arbFiniteAffineBox(), (box) => {
        const matrix = affineBoxTransform(box);
        const got = [
          { x: 0, y: 0 },
          { x: box.width, y: 0 },
          { x: box.width, y: box.height },
          { x: 0, y: box.height },
        ].map((point) => mapAffinePoint(matrix, point));
        const want = getRotatedCornersWorld(
          box.x,
          box.y,
          box.width,
          box.height,
          box.rotation,
          box.skew,
        );

        expectPointsClose(got, want, 9);
      }),
    );
  });
});
