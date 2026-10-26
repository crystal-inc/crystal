import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  mapAffinePoint,
  mapAffineVector,
  rotationAffine,
  concatAffine,
  translateAffine,
} from '../../../src/geometry';
import { resizeScope } from '../../../src/selection/resizeScope';

it.prop(
  [
    fc.integer({ min: 1, max: 10000 }),
    fc.integer({ min: 1, max: 10000 }),
    fc.integer({ min: -180, max: 180 }),
    fc.constantFrom('nw' as const, 'ne' as const, 'sw' as const, 'se' as const),
    fc.constantFrom('opposite' as const, 'center' as const),
    fc.integer({ min: 50, max: 200 }),
    fc.integer({ min: -200, max: 200 }),
  ],
  { numRuns: 300 },
)(
  'moving across the aspect diagonal preserves scale, for every corner and anchor in rotated boxes',
  (width, height, angle, handle, anchor, percent, offset) => {
    const dx = handle.endsWith('e') ? 1 : -1;
    const dy = handle.startsWith('s') ? 1 : -1;
    const reach = anchor === 'center' ? 2 : 1;
    const boxToParent = concatAffine(
      translateAffine(450, -700),
      rotationAffine(angle),
    );
    const box = { width, height, boxToParent };
    const along = {
      x: (dx * width * (percent / 100 - 1)) / reach,
      y: (dy * height * (percent / 100 - 1)) / reach,
    };
    const across = {
      x: (dy * height * offset) / 100,
      y: (-dx * width * offset) / 100,
    };
    const transform = (delta: { x: number; y: number }) =>
      resizeScope({
        handle,
        anchor,
        coupling: 'uniform',
        box,
        delta: mapAffineVector(boxToParent, delta),
      });
    const reference = transform(along);
    const transverse = transform({
      x: along.x + across.x,
      y: along.y + across.y,
    });
    for (const corner of [
      { x: 0, y: 0 },
      { x: width, y: height },
    ]) {
      const point = mapAffinePoint(boxToParent, corner);
      const expected = mapAffinePoint(reference, point);
      const actual = mapAffinePoint(transverse, point);
      expect(actual.x).toBeCloseTo(expected.x, 6);
      expect(actual.y).toBeCloseTo(expected.y, 6);
    }
  },
);
