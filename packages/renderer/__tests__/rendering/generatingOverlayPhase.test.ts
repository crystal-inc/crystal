import { describe, it, expect } from 'vitest';
import {
  computeGeneratingPhase,
  appearFadeAlpha,
  removeFadeAlpha,
  blobCenterFrac,
  gaussianFalloff,
} from '../../src/rendering/generatingOverlayPhase';
import {
  GENERATING_PULSE_PERIOD_MS,
  GENERATING_PULSE_MIN_ALPHA,
  GENERATING_PULSE_MAX_ALPHA,
  GENERATING_APPEAR_FADE_MS,
  GENERATING_REMOVE_FADE_MS,
  SKELETON_BLOB_DRIFT_FRAC,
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

describe('blobCenterFrac', () => {
  it('stays within 0.5 ± DRIFT (⊂ [0,1]) for any time + phase', () => {
    for (let t = 0; t <= 20; t += 0.37) {
      for (const p of [0, 1, 2.5, 4.2, 6]) {
        const { fx, fy } = blobCenterFrac(t, p);
        expect(fx).toBeGreaterThanOrEqual(0.5 - SKELETON_BLOB_DRIFT_FRAC - 1e-9);
        expect(fx).toBeLessThanOrEqual(0.5 + SKELETON_BLOB_DRIFT_FRAC + 1e-9);
        expect(fy).toBeGreaterThanOrEqual(0.5 - SKELETON_BLOB_DRIFT_FRAC - 1e-9);
        expect(fy).toBeLessThanOrEqual(0.5 + SKELETON_BLOB_DRIFT_FRAC + 1e-9);
      }
    }
  });

  it('is deterministic for the same inputs', () => {
    expect(blobCenterFrac(1.25, 2)).toEqual(blobCenterFrac(1.25, 2));
  });

  it('drifts over time (the center moves as t advances)', () => {
    const a = blobCenterFrac(0, 0);
    const b = blobCenterFrac(3, 0);
    expect(a.fx === b.fx && a.fy === b.fy).toBe(false);
  });

  it('desyncs across phases (different elements land at different centers)', () => {
    const a = blobCenterFrac(1, 0);
    const b = blobCenterFrac(1, 2.5);
    expect(a.fx === b.fx && a.fy === b.fy).toBe(false);
  });

  it('treats non-finite time/phase as zero', () => {
    expect(blobCenterFrac(Number.NaN, 0)).toEqual(blobCenterFrac(0, 0));
    expect(blobCenterFrac(0, Number.POSITIVE_INFINITY)).toEqual(blobCenterFrac(0, 0));
  });
});

describe('gaussianFalloff', () => {
  it('is 1 at the center (d2=0) and decreases with distance', () => {
    expect(gaussianFalloff(0, 100)).toBeCloseTo(1, 9);
    const near = gaussianFalloff(50, 100);
    const far = gaussianFalloff(400, 100);
    expect(near).toBeLessThan(1);
    expect(far).toBeLessThan(near);
  });

  it('stays within (0, 1] for positive sigma + finite distance', () => {
    for (let d2 = 0; d2 <= 5000; d2 += 137) {
      const v = gaussianFalloff(d2, 250);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('guards degenerate sigma + non-finite inputs → 0', () => {
    expect(gaussianFalloff(10, 0)).toBe(0);
    expect(gaussianFalloff(10, -5)).toBe(0);
    expect(gaussianFalloff(Number.NaN, 100)).toBe(0);
    expect(gaussianFalloff(-1, 100)).toBe(0);
  });
});

describe('appearFadeAlpha', () => {
  it('is fully transparent at t=0 and fully opaque at t >= APPEAR_FADE_MS', () => {
    expect(appearFadeAlpha(0)).toBeCloseTo(0, 5);
    expect(appearFadeAlpha(GENERATING_APPEAR_FADE_MS)).toBe(1);
    expect(appearFadeAlpha(GENERATING_APPEAR_FADE_MS + 100)).toBe(1);
  });

  it('is monotonically increasing over the fade window', () => {
    let prev = appearFadeAlpha(0);
    for (let t = 5; t <= GENERATING_APPEAR_FADE_MS; t += 5) {
      const cur = appearFadeAlpha(t);
      expect(cur).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = cur;
    }
  });

  it('stays within [0, 1] for any input', () => {
    for (let t = -50; t <= GENERATING_APPEAR_FADE_MS * 2; t += 7) {
      const a = appearFadeAlpha(t);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
  });

  it('treats non-finite or negative elapsed time as just-appeared (t=0)', () => {
    expect(appearFadeAlpha(-10)).toBeCloseTo(0, 5);
    expect(appearFadeAlpha(Number.NaN)).toBeCloseTo(0, 5);
    expect(appearFadeAlpha(Number.POSITIVE_INFINITY)).toBeCloseTo(0, 5);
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
