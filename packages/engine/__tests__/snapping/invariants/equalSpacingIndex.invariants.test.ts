import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  computeEqualSpacing,
  type EqualSpacingSegment,
} from '../../../src/snapping/computeEqualSpacing';
import { SnapTargetIndex } from '../../../src/snapping/SnapTargetIndex';
import type { SnapTarget } from '../../../src/snapping/types';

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
