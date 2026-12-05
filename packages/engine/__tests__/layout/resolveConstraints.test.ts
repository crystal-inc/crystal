import { describe, it, expect } from 'vitest';
import {
  resolveConstraints,
  type ConstraintChildInput,
  type ConstraintPatch,
} from '../../src/layout/resolveConstraints';
import type { ConstraintValue } from '../../src/nodes/types';

/** One child spanning the whole axis math: local (x,y,w,h) with per-axis constraints. */
function child(
  horizontal: ConstraintValue,
  vertical: ConstraintValue,
  t: { x: number; y: number; width: number; height: number },
): ConstraintChildInput {
  return { id: 'c', transform: t, constraints: { horizontal, vertical } };
}

const OLD = { width: 100, height: 100 };
const CONSTRAINT_VALUES = ['min', 'center', 'max', 'stretch', 'scale'] as const;

it('resolves every margin mode on both axes in one frame resize', () => {
  const transform = { x: 10, y: 20, width: 20, height: 30 };
  const children = CONSTRAINT_VALUES.map((mode) => ({
    ...child(mode, mode, transform),
    id: mode,
  }));
  expect(
    resolveConstraints(OLD, { width: 200, height: 300 }, children),
  ).toEqual(
    new Map<string, ConstraintPatch>([
      ['max', { x: 110, y: 220 }],
      ['center', { x: 60, y: 120 }],
      ['stretch', { width: 120, height: 230 }],
      ['scale', { x: 20, y: 60, width: 40, height: 90 }],
    ]),
  );
});

describe('resolveConstraints — combined + edge cases', () => {
  it('all 25 horizontal/vertical mode pairs compose as independent axes', () => {
    const transform = { x: 10, y: 15, width: 20, height: 25 };
    const both = { width: 160, height: 180 };

    for (const horizontal of CONSTRAINT_VALUES) {
      for (const vertical of CONSTRAINT_VALUES) {
        const combined =
          resolveConstraints(OLD, both, [
            child(horizontal, vertical, transform),
          ]).get('c') ?? {};
        const horizontalOnly =
          resolveConstraints(OLD, { ...OLD, width: both.width }, [
            child(horizontal, 'min', transform),
          ]).get('c') ?? {};
        const verticalOnly =
          resolveConstraints(OLD, { ...OLD, height: both.height }, [
            child('min', vertical, transform),
          ]).get('c') ?? {};

        expect(combined).toEqual({ ...horizontalOnly, ...verticalOnly });
      }
    }
  });

  it('a corner child { horizontal: stretch, vertical: scale } resolves both axes', () => {
    const both = { width: 200, height: 200 };
    const t = { x: 10, y: 10, width: 20, height: 20 };
    const out = resolveConstraints(OLD, both, [child('stretch', 'scale', t)]);
    // horizontal stretch: w' = 200 - 10 - (100-30) = 120.
    // vertical scale (s=2): y' = 20, h' = 40.
    expect(out.get('c')).toEqual({ width: 120, y: 20, height: 40 });
  });

  it('W0 === 0 guard: no div-by-zero, horizontal falls back to min; vertical still resolves', () => {
    const out = resolveConstraints(
      { width: 0, height: 100 },
      { width: 200, height: 200 },
      [child('scale', 'stretch', { x: 0, y: 10, width: 10, height: 20 })],
    );
    // horizontal (scale) skipped by the W0=0 guard (no x/width key);
    // vertical (stretch): h' = 200 - 10 - (100-30) = 120.
    expect(out.get('c')).toEqual({ height: 120 });
  });

  it('a shrink case: stretch clamps the width to 0, never negative', () => {
    // Frame shrinks 100 → 20; a child at x=10, w=80 (right margin 10).
    // w' = 20 - 10 - 10 = 0 → clamps to 0, not negative.
    const out = resolveConstraints(OLD, { width: 20, height: 100 }, [
      child('stretch', 'min', { x: 10, y: 0, width: 80, height: 10 }),
    ]);
    expect(out.get('c')).toEqual({ width: 0 });
  });

  it('a harder shrink: stretch would go negative → clamped to 0', () => {
    // Frame shrinks 100 → 5; child x=10 already past the new width.
    // w' = 5 - 10 - 10 = -15 → clamp to 0.
    const out = resolveConstraints(OLD, { width: 5, height: 100 }, [
      child('stretch', 'min', { x: 10, y: 0, width: 80, height: 10 }),
    ]);
    expect(out.get('c')).toEqual({ width: 0 });
  });

  it('emits nothing when the size did not change (identity)', () => {
    const out = resolveConstraints(OLD, { width: 100, height: 100 }, [
      child('max', 'center', { x: 10, y: 10, width: 20, height: 20 }),
    ]);
    expect(out.size).toBe(0);
  });
});
