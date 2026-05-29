import { describe, it, expect } from 'vitest';
import {
  appearFadeAlpha,
  removeFadeAlpha,
} from '../../src/rendering/generatingOverlayPhase';
import {
  GENERATING_APPEAR_FADE_MS,
  GENERATING_REMOVE_FADE_MS,
} from '../../src/config';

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
