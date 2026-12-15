import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  computeEqualSpacing,
  type EqualSpacingSegment,
} from '../../../src/snapping/computeEqualSpacing';
import { computeSnap } from '../../../src/snapping/computeSnap';
import { SnapTargetIndex } from '../../../src/snapping/SnapTargetIndex';
import type { SnapAxis, SnapTarget } from '../../../src/snapping/types';

// Small integer boxes, so touching edges, ties and nesting come up often.
const box = fc.record({
  x: fc.integer({ min: -40, max: 40 }),
  y: fc.integer({ min: -40, max: 40 }),
  width: fc.integer({ min: 0, max: 30 }),
  height: fc.integer({ min: 0, max: 30 }),
});

/** The marks as drawn along their axis; a tie may name either neighbour. */
const marks = (segments: readonly EqualSpacingSegment[]) =>
  segments.map(({ distance, x1, x2, y1, y2 }) =>
    y1 === y2
      ? { axis: 'x', from: x1, to: x2, distance }
      : { axis: 'y', from: y1, to: y2, distance },
  );

const scene = fc
  .array(fc.tuple(box, fc.boolean()), { maxLength: 12 })
  .map((raw): SnapTarget[] =>
    raw.map(([bounds, frame], i) => ({
      id: `t${i}`,
      kind: frame ? 'frame' : 'object',
      bounds,
    })),
  );

describe('SnapTargetIndex.equalSpacing', () => {
  it.prop([box, fc.array(fc.tuple(box, fc.boolean()), { maxLength: 12 })], {
    numRuns: 2000,
  })('marks the same equal gaps as a scan of every target', (moving, raw) => {
    const targets: SnapTarget[] = raw.map(([bounds, frame], i) => ({
      id: `t${i}`,
      kind: frame ? 'frame' : 'object',
      bounds,
    }));
    expect(marks(new SnapTargetIndex(targets).equalSpacing(moving))).toEqual(
      marks(computeEqualSpacing(moving, targets)),
    );
  });
});

describe('snapping to equal spacing', () => {
  it.prop([box, scene, fc.integer({ min: 0, max: 8 })], { numRuns: 2000 })(
    'the index and a scan of every target snap a move to the same place',
    (moving, targets, threshold) => {
      const constraints = { equalSpacing: true };
      const indexed = new SnapTargetIndex(targets).compute(
        moving,
        threshold,
        constraints,
      );
      const scanned = computeSnap(moving, targets, threshold, constraints);
      expect({ x: indexed.x, y: indexed.y }).toEqual({
        x: scanned.x,
        y: scanned.y,
      });
    },
  );

  it.prop(
    [
      box,
      scene,
      fc.integer({ min: 1, max: 8 }),
      fc.constantFrom<SnapAxis>('x', 'y'),
      fc.boolean(),
    ],
    { numRuns: 4000 },
  )(
    'a move snapped with no guide on its axis lands with both gaps equal',
    (moving, targets, threshold, axis, locked) => {
      // Free, the other axis snaps too and can bring a nearer neighbour
      // alongside the box where it lands.
      const result = new SnapTargetIndex(targets).compute(moving, threshold, {
        equalSpacing: true,
        ...(locked && { allowedAxes: [axis] }),
      });
      const moved = result[axis] !== moving[axis];
      if (!moved || result.guides.some((guide) => guide.axis === axis)) return;
      const landed = { ...moving, x: result.x, y: result.y };
      expect(
        marks(computeEqualSpacing(landed, targets, 1e-9)).filter(
          (mark) => mark.axis === axis,
        ),
      ).toHaveLength(2);
    },
  );
});
