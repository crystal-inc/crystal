import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import {
  IDENTITY_AFFINE,
  transformAffine,
  type Point,
} from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';
import { applyScopeTransform } from '../../../src/selection/applyScopeTransform';
import { rotateScope } from '../../../src/selection/rotateScope';
import type { Scope } from '../../../src/selection/types';
import {
  asymmetricScopeMembers,
  finitePivot,
  nonZeroRotationDelta,
} from './_arbitraries';

// Six calibration runs peaked at 9.76e-15 for distances and 1.62e-13 for the
// two-decomposition corner round trip. These ceilings keep >600× headroom.
const DISTANCE_REL_TOLERANCE = 1e-11;
const ROUND_TRIP_REL_TOLERANCE = 1e-10;

function memberScope(members: readonly TransformComponent[]): Scope {
  return {
    parentId: null,
    members: members.map((transform, index) => ({
      id: `member-${index}`,
      transform,
    })),
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

function center(transform: TransformComponent): Point {
  return {
    x: transform.x + transform.width / 2,
    y: transform.y + transform.height / 2,
  };
}

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function expectDistance(actual: number, expected: number): void {
  const relativeError = Math.abs(actual - expected) / Math.max(1, expected);
  expect(relativeError).toBeLessThanOrEqual(DISTANCE_REL_TOLERANCE);
}

function transformedMembers(
  scope: Scope,
  pivot: Point,
  deltaDeg: number,
): TransformComponent[] {
  const patches = applyScopeTransform(
    scope,
    rotateScope(scope, { pivot, deltaDeg }),
  );
  return scope.members.map(({ id }) => patches.get(id) as TransformComponent);
}

/** Visible corners from the production affine, mapped by independent cells. */
function visibleCorners(transform: TransformComponent): readonly Point[] {
  const matrix = transformAffine(transform);
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ].map((point) => ({
    x: matrix.a * point.x + matrix.c * point.y + matrix.tx,
    y: matrix.b * point.x + matrix.d * point.y + matrix.ty,
  }));
}

function expectPointRoundTrip(actual: Point, expected: Point): void {
  const scale = Math.max(1, Math.abs(expected.x), Math.abs(expected.y));
  const relativeError = distance(actual, expected) / scale;
  expect(relativeError).toBeLessThanOrEqual(ROUND_TRIP_REL_TOLERANCE);
}

describe('rigid scope rotation invariants', () => {
  it.prop([asymmetricScopeMembers(), finitePivot(), nonZeroRotationDelta()], {
    numRuns: 300,
  })(
    'arbitrary-pivot rotation preserves every pivot and pairwise centre distance',
    (members, pivot, deltaDeg) => {
      const scope = memberScope(members);
      const rotated = transformedMembers(scope, pivot, deltaDeg);
      const beforeCenters = members.map(center);
      const afterCenters = rotated.map(center);

      for (const [index, before] of beforeCenters.entries()) {
        expectDistance(
          distance(afterCenters[index]!, pivot),
          distance(before, pivot),
        );
        for (let other = index + 1; other < beforeCenters.length; other += 1) {
          expectDistance(
            distance(afterCenters[index]!, afterCenters[other]!),
            distance(before, beforeCenters[other]!),
          );
        }
      }
    },
  );

  it.prop([asymmetricScopeMembers(), finitePivot(), nonZeroRotationDelta()], {
    numRuns: 200,
  })(
    'theta then minus-theta about the exact stored pivot restores every visible corner',
    (members, pivot, deltaDeg) => {
      const storedPivot = Object.freeze({ ...pivot });
      const forwardScope = memberScope(members);
      const forward = transformedMembers(forwardScope, storedPivot, deltaDeg);
      const reverseScope = memberScope(forward);
      const restored = transformedMembers(reverseScope, storedPivot, -deltaDeg);

      for (const [index, original] of members.entries()) {
        const originalCorners = visibleCorners(original);
        const restoredCorners = visibleCorners(restored[index]!);
        for (const [cornerIndex, expected] of originalCorners.entries()) {
          expectPointRoundTrip(restoredCorners[cornerIndex]!, expected);
        }
      }
    },
  );
});
