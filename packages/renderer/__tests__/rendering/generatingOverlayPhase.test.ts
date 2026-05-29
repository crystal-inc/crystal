import { describe, it, expect } from 'vitest';
import {
  computeGeneratingPhase,
  sweepBandX,
  removeFadeAlpha,
} from '../../src/rendering/generatingOverlayPhase';
import {
  GENERATING_PULSE_PERIOD_MS,
  GENERATING_PULSE_MIN_ALPHA,
  GENERATING_PULSE_MAX_ALPHA,
  GENERATING_SHIMMER_PERIOD_MS,
  GENERATING_REMOVE_FADE_MS,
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

  it('produces a sawtooth shimmerOffset in [0, 1) that wraps each shimmer period', () => {
    expect(computeGeneratingPhase(0).shimmerOffset).toBeCloseTo(0, 5);
    expect(computeGeneratingPhase(GENERATING_SHIMMER_PERIOD_MS / 2).shimmerOffset).toBeCloseTo(0.5, 5);
    // Just before a full period → near 1.
    expect(computeGeneratingPhase(GENERATING_SHIMMER_PERIOD_MS - 1).shimmerOffset).toBeGreaterThan(0.99);
    // Exactly one period → wraps back to 0.
    expect(computeGeneratingPhase(GENERATING_SHIMMER_PERIOD_MS).shimmerOffset).toBeCloseTo(0, 5);
    for (let t = 0; t <= 5000; t += 53) {
      const { shimmerOffset } = computeGeneratingPhase(t);
      expect(shimmerOffset).toBeGreaterThanOrEqual(0);
      expect(shimmerOffset).toBeLessThan(1);
    }
  });

  it('treats non-finite or negative elapsed time as zero', () => {
    const zero = computeGeneratingPhase(0);
    expect(computeGeneratingPhase(-10)).toEqual(zero);
    expect(computeGeneratingPhase(Number.NaN)).toEqual(zero);
    expect(computeGeneratingPhase(Number.POSITIVE_INFINITY)).toEqual(zero);
  });
});

describe('sweepBandX', () => {
  // A shape at [100, 100+200] with a 60px band.
  const LEFT = 100;
  const WIDTH = 200;
  const BAND = 60;

  it('starts fully off the RIGHT edge at offset 0', () => {
    // right = 300; band fully off right → left edge at 300 + 60.
    expect(sweepBandX(LEFT, WIDTH, BAND, 0)).toBeCloseTo(LEFT + WIDTH + BAND, 5);
  });

  it('ends fully off the LEFT edge at offset 1', () => {
    // band fully off left → left edge at 100 - 60.
    expect(sweepBandX(LEFT, WIDTH, BAND, 1)).toBeCloseTo(LEFT - BAND, 5);
  });

  it('travels right→left: x strictly decreases as offset increases', () => {
    let prev = Number.POSITIVE_INFINITY;
    for (let o = 0; o <= 1; o += 0.05) {
      const x = sweepBandX(LEFT, WIDTH, BAND, o);
      expect(x).toBeLessThan(prev);
      prev = x;
    }
  });

  it('is linear in offset (midpoint is the average of the endpoints)', () => {
    const start = sweepBandX(LEFT, WIDTH, BAND, 0);
    const end = sweepBandX(LEFT, WIDTH, BAND, 1);
    expect(sweepBandX(LEFT, WIDTH, BAND, 0.5)).toBeCloseTo((start + end) / 2, 5);
  });

  it('clamps out-of-range / non-finite offsets to [0, 1]', () => {
    expect(sweepBandX(LEFT, WIDTH, BAND, -2)).toBeCloseTo(sweepBandX(LEFT, WIDTH, BAND, 0), 5);
    expect(sweepBandX(LEFT, WIDTH, BAND, 5)).toBeCloseTo(sweepBandX(LEFT, WIDTH, BAND, 1), 5);
    expect(sweepBandX(LEFT, WIDTH, BAND, Number.NaN)).toBeCloseTo(sweepBandX(LEFT, WIDTH, BAND, 0), 5);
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
