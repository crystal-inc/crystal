import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  affineBoxCenter,
  affineBoxTransform,
  concatAffine,
  decomposeAffine,
  getRotatedCornersWorld,
  isFiniteAffine,
  isFiniteAffineBox,
  mapAffinePoint,
  scaleAffine,
  transformAffine,
  transformComponentFromAffine,
  type AffineBox,
  type Affine2D,
} from '../../src/geometry';
import type { TransformComponent } from '../../src/nodes/types';
import { expectPointsClose, localCorners } from './invariants/_affineBoxChecks';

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

describe('affineBox', () => {
  it.each(['x', 'y', 'width', 'height', 'rotation', 'skew'] as const)(
    'rejects a box whose %s cell is non-finite',
    (field) => {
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
    },
  );

  it('accepts finite zero-size and mirrored-dimension boxes', () => {
    expect(
      isFiniteAffineBox({
        x: 10,
        y: 20,
        width: 0,
        height: -40,
        rotation: 17,
        skew: -11,
      }),
    ).toBe(true);
  });

  it('places the centre and ordered corners of a rotated, sheared box', () => {
    const box: AffineBox = {
      x: 10,
      y: -20,
      width: 120,
      height: 80,
      rotation: 90,
      skew: 30,
    };
    const matrix = affineBoxTransform(box);
    // Rotate about (70,20). The sheared local Y direction is (-cos 30°, 1/2).
    const corners = [
      { x: 104.6410161514, y: -60 },
      { x: 104.6410161514, y: 60 },
      { x: 35.3589838486, y: 100 },
      { x: 35.3589838486, y: -20 },
    ];
    expectPointsClose([affineBoxCenter(box)], [{ x: 70, y: 20 }], 9);
    expectPointsClose(
      localCorners(box).map((point) => mapAffinePoint(matrix, point)),
      corners,
      9,
    );
    expectPointsClose(
      getRotatedCornersWorld(
        box.x,
        box.y,
        box.width,
        box.height,
        box.rotation,
        box.skew,
      ),
      corners,
      9,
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

  it('reconstructs rotation, skew, and horizontal reflection from an affine', () => {
    const source: TransformComponent = {
      x: 17,
      y: -23,
      width: 120,
      height: 80,
      rotation: -31,
      skew: 19,
      flipHorizontal: true,
    };
    const composed = concatAffine(
      { a: 1, b: 0, c: 0, d: 1, tx: 300, ty: -140 },
      concatAffine(
        transformAffine({
          x: -40,
          y: 70,
          width: 1,
          height: 1,
          rotation: 43,
          skew: -27,
          flipHorizontal: true,
        }),
        scaleAffine(2, 3),
      ),
    );

    const result = transformComponentFromAffine(source, composed);

    expect(result).not.toBeNull();
    expectPointsClose(
      localCorners(source).map((point) => mapAffinePoint(composed, point)),
      localCorners(result!).map((point) =>
        mapAffinePoint(transformAffine(result!), point),
      ),
      8,
    );
    expect(result!.flipHorizontal).toBe(decomposeAffine(composed).scaleX < 0);
  });

  it('keeps a zero-size source valid', () => {
    const source: TransformComponent = {
      x: 10,
      y: 20,
      width: 0,
      height: 40,
      rotation: 15,
      skew: -12,
    };

    const result = transformComponentFromAffine(
      source,
      transformAffine(source),
    );

    expect(result).not.toBeNull();
    expect(result!.width).toBe(0);
    expectPointsClose(
      localCorners(source).map((point) =>
        mapAffinePoint(transformAffine(source), point),
      ),
      localCorners(result!).map((point) =>
        mapAffinePoint(transformAffine(result!), point),
      ),
      8,
    );
  });

  it('rejects non-finite decomposed or reconstructed scalar values', () => {
    const source: TransformComponent = {
      x: 10,
      y: 20,
      width: 30,
      height: 40,
      rotation: 0,
    };

    expect(
      transformComponentFromAffine(source, {
        a: Number.POSITIVE_INFINITY,
        b: 0,
        c: 0,
        d: 1,
        tx: 0,
        ty: 0,
      }),
    ).toBeNull();

    const overflowingDecomposition: Affine2D = {
      a: Number.MAX_VALUE,
      b: Number.MAX_VALUE,
      c: 0,
      d: 1,
      tx: 0,
      ty: 0,
    };
    expect(isFiniteAffine(overflowingDecomposition)).toBe(true);
    expect(
      Number.isFinite(decomposeAffine(overflowingDecomposition).scaleX),
    ).toBe(false);
    expect(
      transformComponentFromAffine(source, overflowingDecomposition),
    ).toBeNull();

    expect(
      transformComponentFromAffine(
        { ...source, width: Number.MAX_VALUE },
        {
          a: 2,
          b: 0,
          c: 0,
          d: 1,
          tx: 0,
          ty: 0,
        },
      ),
    ).toBeNull();
  });
});
