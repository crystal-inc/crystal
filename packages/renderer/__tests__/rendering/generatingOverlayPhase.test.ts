import { describe, it, expect } from 'vitest';
import {
  computeGeneratingPhase,
  skeletonBreatheAlpha,
  removeFadeAlpha,
} from '../../src/rendering/generatingOverlayPhase';
import {
  GENERATING_PULSE_PERIOD_MS,
  GENERATING_PULSE_MIN_ALPHA,
  GENERATING_PULSE_MAX_ALPHA,
  GENERATING_REMOVE_FADE_MS,
  SKELETON_BREATHE_MIN_ALPHA,
  SKELETON_BREATHE_MAX_ALPHA,
  SKELETON_BREATHE_PERIOD_MS,
} from '../../src/config';

describe('computeGeneratingPhase', () => {
  it('keeps borderAlpha within [MIN, MAX] for any elapsed time', () => {
    for (let t = 0; t <= 5000; t += 37) {
      const { borderAlpha } = computeGeneratingPhase(t);
      expect(borderAlpha).toBeGreaterThanOrEqual(GENERATING_PULSE_MIN_ALPHA - 1e-9);
      expect(borderAlpha).toBeLessThanOrEqual(GENERATING_PULSE_MAX_ALPHA + 1e-9);
    }
  });

  it('starts the border pulse at the midpoint and rises', () => {
    const mid = (GENERATING_PULSE_MIN_ALPHA + GENERATING_PULSE_MAX_ALPHA) / 2;
    expect(computeGeneratingPhase(0).borderAlpha).toBeCloseTo(mid, 5);
    // A small step into the period should increase alpha (sine rising from 0).
    expect(computeGeneratingPhase(50).borderAlpha).toBeGreaterThan(mid);
  });

  it('reaches max alpha at a quarter period and min at three-quarters', () => {
    const quarter = GENERATING_PULSE_PERIOD_MS / 4;
    const threeQuarter = (GENERATING_PULSE_PERIOD_MS * 3) / 4;
    expect(computeGeneratingPhase(quarter).borderAlpha).toBeCloseTo(GENERATING_PULSE_MAX_ALPHA, 5);
    expect(computeGeneratingPhase(threeQuarter).borderAlpha).toBeCloseTo(GENERATING_PULSE_MIN_ALPHA, 5);
  });

  it('is periodic over the pulse period', () => {
    const a = computeGeneratingPhase(123);
    const b = computeGeneratingPhase(123 + GENERATING_PULSE_PERIOD_MS);
    expect(b.borderAlpha).toBeCloseTo(a.borderAlpha, 5);
  });

  it('treats non-finite or negative elapsed time as zero', () => {
    const zero = computeGeneratingPhase(0);
    expect(computeGeneratingPhase(-10)).toEqual(zero);
    expect(computeGeneratingPhase(Number.NaN)).toEqual(zero);
    expect(computeGeneratingPhase(Number.POSITIVE_INFINITY)).toEqual(zero);
  });
});

describe('skeletonBreatheAlpha', () => {
  it('stays within [MIN, MAX] for any elapsed time', () => {
    for (let t = 0; t <= 5000; t += 31) {
      const a = skeletonBreatheAlpha(t);
      expect(a).toBeGreaterThanOrEqual(SKELETON_BREATHE_MIN_ALPHA - 1e-9);
      expect(a).toBeLessThanOrEqual(SKELETON_BREATHE_MAX_ALPHA + 1e-9);
    }
  });

  it('starts at the midpoint and rises', () => {
    const mid = (SKELETON_BREATHE_MIN_ALPHA + SKELETON_BREATHE_MAX_ALPHA) / 2;
    expect(skeletonBreatheAlpha(0)).toBeCloseTo(mid, 5);
    expect(skeletonBreatheAlpha(50)).toBeGreaterThan(mid);
  });

  it('reaches max at a quarter period and min at three-quarters', () => {
    expect(skeletonBreatheAlpha(SKELETON_BREATHE_PERIOD_MS / 4)).toBeCloseTo(SKELETON_BREATHE_MAX_ALPHA, 5);
    expect(skeletonBreatheAlpha((SKELETON_BREATHE_PERIOD_MS * 3) / 4)).toBeCloseTo(SKELETON_BREATHE_MIN_ALPHA, 5);
  });

  it('is periodic over the breathe period', () => {
    expect(skeletonBreatheAlpha(200 + SKELETON_BREATHE_PERIOD_MS)).toBeCloseTo(skeletonBreatheAlpha(200), 5);
  });

  it('treats non-finite / negative time as zero', () => {
    const zero = skeletonBreatheAlpha(0);
    expect(skeletonBreatheAlpha(-10)).toBeCloseTo(zero, 5);
    expect(skeletonBreatheAlpha(Number.NaN)).toBeCloseTo(zero, 5);
  });
});

describe('removeFadeAlpha', () => {
  it('is fully opaque at t=0 and fully faded at t >= REMOVE_FADE_MS', () => {
    expect(removeFadeAlpha(0)).toBeCloseTo(1, 5);
    expect(removeFadeAlpha(GENERATING_REMOVE_FADE_MS)).toBe(0);
    expect(removeFadeAlpha(GENERATING_REMOVE_FADE_MS + 100)).toBe(0);
  });

  it('is monotonically decreasing over the fade window', () => {
    let prev = removeFadeAlpha(0);
    for (let t = 5; t <= GENERATING_REMOVE_FADE_MS; t += 5) {
      const cur = removeFadeAlpha(t);
      expect(cur).toBeLessThanOrEqual(prev + 1e-9);
      prev = cur;
    }
  });

  it('stays within [0, 1] for any input', () => {
    for (let t = -50; t <= GENERATING_REMOVE_FADE_MS * 2; t += 7) {
      const a = removeFadeAlpha(t);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
  });

  it('treats non-finite or negative elapsed time as fully opaque (t=0)', () => {
    expect(removeFadeAlpha(-10)).toBeCloseTo(1, 5);
    expect(removeFadeAlpha(Number.NaN)).toBeCloseTo(1, 5);
    expect(removeFadeAlpha(Number.POSITIVE_INFINITY)).toBeCloseTo(1, 5);
  });
});
