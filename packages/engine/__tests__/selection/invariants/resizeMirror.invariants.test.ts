import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';
import {
  IDENTITY_AFFINE,
  transformAffine,
  type Affine2D,
  type HandlePosition,
  type Point,
} from '../../../src/geometry';
import type { TransformComponent } from '../../../src/nodes/types';
import { applyScopeTransform } from '../../../src/selection/applyScopeTransform';
import {
  MIN_RESIZE_SCALE,
  resizeScope,
} from '../../../src/selection/resizeScope';
import type { Scope, ScopeSelectionBox } from '../../../src/selection/types';
import { orientedResizeFixture } from './_arbitraries';

// Six calibration runs peaked at 5.83e-15 relative anchor drift.
const ANCHOR_REL_TOLERANCE = 1e-11;

interface CrossingCase {
  readonly handle: HandlePosition;
  readonly axis: 'x' | 'y';
  readonly direction: -1 | 1;
  readonly fixedUnit: readonly [number, number];
}

/**
 * Every active handle axis, with the opposite anchor written independently as
 * unit-box coordinates. Corner handles appear once per axis: crossing one
 * anchor line at a time is what makes a single determinant sign transition a
 * well-defined law (crossing both simultaneously is two mirrors).
 */
const CROSSINGS: readonly CrossingCase[] = [
  { handle: 'e', axis: 'x', direction: 1, fixedUnit: [0, 0.5] },
  { handle: 'w', axis: 'x', direction: -1, fixedUnit: [1, 0.5] },
  { handle: 'n', axis: 'y', direction: -1, fixedUnit: [0.5, 1] },
  { handle: 's', axis: 'y', direction: 1, fixedUnit: [0.5, 0] },
  { handle: 'ne', axis: 'x', direction: 1, fixedUnit: [0, 1] },
  { handle: 'ne', axis: 'y', direction: -1, fixedUnit: [0, 1] },
  { handle: 'nw', axis: 'x', direction: -1, fixedUnit: [1, 1] },
  { handle: 'nw', axis: 'y', direction: -1, fixedUnit: [1, 1] },
  { handle: 'se', axis: 'x', direction: 1, fixedUnit: [0, 0] },
  { handle: 'se', axis: 'y', direction: 1, fixedUnit: [0, 0] },
  { handle: 'sw', axis: 'x', direction: -1, fixedUnit: [1, 0] },
  { handle: 'sw', axis: 'y', direction: 1, fixedUnit: [1, 0] },
];

// Before the anchor, immediately on both sides while inside the floor, and
// clearly beyond it. An exact zero is not used: projecting a rotated parent
// delta into the box frame can round it to either signed side of zero. These
// bracketing values state the stable crossing law, with signs +,+,-,-.
const CROSSING_FACTORS = [
  0.5,
  MIN_RESIZE_SCALE / 2,
  -MIN_RESIZE_SCALE / 2,
  -0.5,
] as const;

function memberScope(member: TransformComponent): Scope {
  return {
    parentId: null,
    members: [{ id: 'member', transform: member }],
    carried: [],
    parentWorld: IDENTITY_AFFINE,
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    orientation: 0,
  };
}

function mapPoint(matrix: Affine2D, point: Point): Point {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.tx,
    y: matrix.b * point.x + matrix.d * point.y + matrix.ty,
  };
}

function mapVector(matrix: Affine2D, vector: Point): Point {
  return {
    x: matrix.a * vector.x + matrix.c * vector.y,
    y: matrix.b * vector.x + matrix.d * vector.y,
  };
}

function determinant(matrix: Affine2D): number {
  return matrix.a * matrix.d - matrix.b * matrix.c;
}

function fixedPoint(box: ScopeSelectionBox, crossing: CrossingCase): Point {
  return mapPoint(box.boxToParent, {
    x: crossing.fixedUnit[0] * box.width,
    y: crossing.fixedUnit[1] * box.height,
  });
}

function deltaForFactor(
  box: ScopeSelectionBox,
  crossing: CrossingCase,
  factor: number,
): Point {
  const extent = crossing.axis === 'x' ? box.width : box.height;
  const movement = ((factor - 1) * extent) / crossing.direction;
  return mapVector(box.boxToParent, {
    x: crossing.axis === 'x' ? movement : 0,
    y: crossing.axis === 'y' ? movement : 0,
  });
}

function finiteVisibleCorners(transform: TransformComponent): readonly Point[] {
  const matrix = transformAffine(transform);
  return [
    { x: 0, y: 0 },
    { x: transform.width, y: 0 },
    { x: transform.width, y: transform.height },
    { x: 0, y: transform.height },
  ].map((corner) => mapPoint(matrix, corner));
}

describe('resize mirror-crossing invariants', () => {
  it.prop([orientedResizeFixture()], { numRuns: 100 })(
    'every handle-axis crossing fixes its anchor, stays finite, and changes determinant sign once',
    ({ member: generatedMember, box }) => {
      // Both authored determinant signs are exercised on every run, rather
      // than relying on a boolean arbitrary eventually choosing each one.
      for (const initiallyMirrored of [false, true]) {
        const member = {
          ...generatedMember,
          flipHorizontal: initiallyMirrored,
        };
        const initialSign = Math.sign(determinant(transformAffine(member)));
        expect(initialSign).not.toBe(0);

        for (const crossing of CROSSINGS) {
          const anchor = fixedPoint(box, crossing);
          const signs: number[] = [];

          for (const factor of CROSSING_FACTORS) {
            const scope = memberScope(member);
            const matrix = resizeScope({
              handle: crossing.handle,
              delta: deltaForFactor(box, crossing, factor),
              anchor: 'opposite',
              coupling: 'free',
              box,
            });
            const held = mapPoint(matrix, anchor);
            const anchorScale = Math.max(
              1,
              Math.abs(anchor.x),
              Math.abs(anchor.y),
            );
            const anchorRelativeError =
              Math.hypot(held.x - anchor.x, held.y - anchor.y) / anchorScale;
            expect(anchorRelativeError).toBeLessThanOrEqual(
              ANCHOR_REL_TOLERANCE,
            );

            const patch = applyScopeTransform(scope, matrix).get(
              'member',
            ) as TransformComponent;
            const outputSign = Math.sign(determinant(transformAffine(patch)));
            signs.push(outputSign);
            expect(
              outputSign,
              `${crossing.handle}/${crossing.axis} factor=${factor} initial=${initialSign}`,
            ).toBe(factor < 0 ? -initialSign : initialSign);

            for (const corner of finiteVisibleCorners(patch)) {
              expect(Number.isFinite(corner.x)).toBe(true);
              expect(Number.isFinite(corner.y)).toBe(true);
            }
          }

          const transitions = signs
            .slice(1)
            .reduce(
              (count, sign, index) => count + Number(sign !== signs[index]),
              0,
            );
          expect(transitions).toBe(1);
        }
      }
    },
  );
});
