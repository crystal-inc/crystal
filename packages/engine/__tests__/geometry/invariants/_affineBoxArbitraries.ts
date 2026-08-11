import { fc } from '@fast-check/vitest';
import {
  concatAffine,
  scaleAffine,
  transformAffine,
  type Affine2D,
} from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';

export function arbTransformComponent(): fc.Arbitrary<TransformComponent> {
  return fc.record({
    x: fc.integer({ min: -10_000, max: 10_000 }),
    y: fc.integer({ min: -10_000, max: 10_000 }),
    width: fc.integer({ min: 0, max: 4_000 }),
    height: fc.integer({ min: 0, max: 4_000 }),
    rotation: fc.integer({ min: -179, max: 179 }),
    skew: fc.integer({ min: -70, max: 70 }),
    flipHorizontal: fc.boolean(),
  });
}

export function arbInvertibleAffine(): fc.Arbitrary<Affine2D> {
  return fc
    .record({
      x: fc.integer({ min: -10_000, max: 10_000 }),
      y: fc.integer({ min: -10_000, max: 10_000 }),
      rotation: fc.integer({ min: -179, max: 179 }),
      skew: fc.integer({ min: -70, max: 70 }),
      flipHorizontal: fc.boolean(),
      scaleX: fc.constantFrom(-3, -2, -1, 1, 2, 3),
      scaleY: fc.constantFrom(-3, -2, -1, 1, 2, 3),
      tx: fc.integer({ min: -10_000, max: 10_000 }),
      ty: fc.integer({ min: -10_000, max: 10_000 }),
    })
    .map(({ scaleX, scaleY, tx, ty, ...basis }) =>
      concatAffine(
        { a: 1, b: 0, c: 0, d: 1, tx, ty },
        concatAffine(
          transformAffine({ ...basis, width: 1, height: 1 }),
          scaleAffine(scaleX, scaleY),
        ),
      ),
    );
}
