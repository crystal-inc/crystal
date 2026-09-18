import fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import {
  resolveConstraints,
  type ConstraintChildInput,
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
const WIDER = { width: 200, height: 100 }; // horizontal grew 100 → 200
const CONSTRAINT_VALUES = ['min', 'center', 'max', 'stretch', 'scale'] as const;

describe('resolveConstraints — per-value horizontal math', () => {
  // Child at x=10, w=20 → left margin 10, right margin 70.
  const t = { x: 10, y: 0, width: 20, height: 10 };

  it('min: left margin floats — x/w unchanged (no patch)', () => {
    const out = resolveConstraints(OLD, WIDER, [child('min', 'min', t)]);
    expect(out.get('c')).toBeUndefined();
  });

  it('max: right margin fixed — x = W1 - rightMargin - w', () => {
    const out = resolveConstraints(OLD, WIDER, [child('max', 'min', t)]);
    // rightMargin = 100 - (10+20) = 70; x' = 200 - 70 - 20 = 110.
    expect(out.get('c')).toEqual({ x: 110 });
  });

  it('center: offset from center fixed', () => {
    const out = resolveConstraints(OLD, WIDER, [child('center', 'min', t)]);
    // off = (10 + 10) - 50 = -30; x' = 100 + (-30) - 10 = 60.
    expect(out.get('c')).toEqual({ x: 60 });
  });

  it('stretch: both margins fixed — width grows by the frame delta', () => {
    const out = resolveConstraints(OLD, WIDER, [child('stretch', 'min', t)]);
    // w' = W1 - x - (W0-(x+w)) = 200 - 10 - 70 = 120; x unchanged.
    expect(out.get('c')).toEqual({ width: 120 });
  });

  it('scale: proportional to the resize ratio', () => {
    const out = resolveConstraints(OLD, WIDER, [child('scale', 'min', t)]);
    // s = 2; x' = 20, w' = 40.
    expect(out.get('c')).toEqual({ x: 20, width: 40 });
  });
});

describe('resolveConstraints — per-value vertical math', () => {
  const TALLER = { width: 100, height: 200 };
  const t = { x: 0, y: 10, width: 10, height: 20 };

  it('max (vertical): y = H1 - bottomMargin - h', () => {
    const out = resolveConstraints(OLD, TALLER, [child('min', 'max', t)]);
    // bottomMargin = 100 - 30 = 70; y' = 200 - 70 - 20 = 110.
    expect(out.get('c')).toEqual({ y: 110 });
  });

  it('center (vertical): offset-from-center preserved', () => {
    const out = resolveConstraints(OLD, TALLER, [child('min', 'center', t)]);
    // off = (10+10) - 50 = -30; y' = 100 - 30 - 10 = 60.
    expect(out.get('c')).toEqual({ y: 60 });
  });

  it('stretch (vertical): height grows by the frame delta', () => {
    const out = resolveConstraints(OLD, TALLER, [child('min', 'stretch', t)]);
    // h' = 200 - 10 - (100-30) = 120.
    expect(out.get('c')).toEqual({ height: 120 });
  });

  it('scale (vertical): proportional', () => {
    const out = resolveConstraints(OLD, TALLER, [child('min', 'scale', t)]);
    expect(out.get('c')).toEqual({ y: 20, height: 40 });
  });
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

  it('axis composition stays independent across valid geometry', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CONSTRAINT_VALUES),
        fc.constantFrom(...CONSTRAINT_VALUES),
        fc.integer({ min: 1, max: 1_000 }),
        fc.integer({ min: 1, max: 1_000 }),
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 0, max: 1_000 }),
        fc.integer({ min: 0, max: 1_000 }),
        (horizontal, vertical, nextWidth, nextHeight, x, y, width, height) => {
          const transform = { x, y, width, height };
          const combined =
            resolveConstraints(OLD, { width: nextWidth, height: nextHeight }, [
              child(horizontal, vertical, transform),
            ]).get('c') ?? {};
          const horizontalOnly =
            resolveConstraints(OLD, { ...OLD, width: nextWidth }, [
              child(horizontal, 'min', transform),
            ]).get('c') ?? {};
          const verticalOnly =
            resolveConstraints(OLD, { ...OLD, height: nextHeight }, [
              child('min', vertical, transform),
            ]).get('c') ?? {};

          expect(combined).toEqual({ ...horizontalOnly, ...verticalOnly });
        },
      ),
    );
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
