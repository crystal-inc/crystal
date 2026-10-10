import { it } from '@fast-check/vitest';
import fc from 'fast-check';
import { expect } from 'vitest';
import {
  extendAffineBoxEnvelope,
  mapAffinePoint,
  type Affine2D,
} from '../../../src/geometry/affine';
import {
  boundsOfMembers,
  memberCorners,
} from '../../../src/selection/memberCorners';
import type { ScopeMember } from '../../../src/selection/types';

const scalar = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom(NaN, Infinity, -Infinity, -0, 0, 1e-13, -1e-13),
);
const member = fc.record({
  id: fc.string(),
  transform: fc.record({
    x: scalar,
    y: scalar,
    width: scalar,
    height: scalar,
    rotation: scalar,
    skew: scalar,
    flipHorizontal: fc.boolean(),
  }),
});

function referenceBounds(members: readonly ScopeMember[]) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const member of members) {
    for (const point of memberCorners(member)) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
  }
  return minX === Infinity
    ? { x: 0, y: 0, width: 0, height: 0 }
    : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

it.prop([fc.array(member, { maxLength: 30 })], { numRuns: 1500 })(
  'preserves the exact ordered corner union, including non-finite and mirrored boxes',
  (members) => {
    expect(boundsOfMembers(members)).toEqual(referenceBounds(members));
  },
);

const matrix = fc.record({
  a: scalar,
  b: scalar,
  c: scalar,
  d: scalar,
  tx: scalar,
  ty: scalar,
});
it.prop([matrix, scalar, scalar, matrix, scalar, scalar], { numRuns: 1500 })(
  'appends exact mapped corners to one envelope without losing previous extremes',
  (first, firstWidth, firstHeight, second, secondWidth, secondHeight) => {
    const actual = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };
    const expected = { ...actual };
    const appendReference = (
      affine: Affine2D,
      width: number,
      height: number,
    ) => {
      for (const point of [
        { x: 0, y: 0 },
        { x: width, y: 0 },
        { x: width, y: height },
        { x: 0, y: height },
      ]) {
        const mapped = mapAffinePoint(affine, point);
        if (mapped.x < expected.minX) expected.minX = mapped.x;
        if (mapped.y < expected.minY) expected.minY = mapped.y;
        if (mapped.x > expected.maxX) expected.maxX = mapped.x;
        if (mapped.y > expected.maxY) expected.maxY = mapped.y;
      }
    };
    extendAffineBoxEnvelope(actual, first, firstWidth, firstHeight);
    appendReference(first, firstWidth, firstHeight);
    expect(actual).toEqual(expected);
    extendAffineBoxEnvelope(actual, second, secondWidth, secondHeight);
    appendReference(second, secondWidth, secondHeight);
    expect(actual).toEqual(expected);
  },
);
