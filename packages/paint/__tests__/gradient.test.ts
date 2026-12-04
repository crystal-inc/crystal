import { describe, it, expect } from 'vitest';
import { interpolateColor, sampleGradient, type RGBA, type ColorStop } from '../src';

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };
const BLUE: RGBA = { r: 0, g: 0, b: 1, a: 1 };
const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

describe('interpolateColor', () => {
  it('produces a color strictly between endpoints at t=0.5', () => {
    const r = interpolateColor(BLACK, WHITE, 0.5);
    // Midpoint must lie strictly between black and white on every channel.
    // OKLCH interpolation produces a perceptually-correct gray (not necessarily 0.5).
    expect(r.r).toBeGreaterThan(0);
    expect(r.r).toBeLessThan(1);
    expect(r.g).toBeGreaterThan(0);
    expect(r.g).toBeLessThan(1);
    expect(r.b).toBeGreaterThan(0);
    expect(r.b).toBeLessThan(1);
    // It should still be an achromatic gray (R=G=B) because both endpoints are achromatic.
    expect(r.r).toBeCloseTo(r.g, 3);
    expect(r.g).toBeCloseTo(r.b, 3);
  });

  // The doc contract: "Endpoints are returned exactly to avoid floating-point
  // drift." Returning the SAME object reference is the strongest form of that —
  // guards the `if (t <= 0) return a` / `if (t >= 1) return b` fast paths.
  it('returns the exact endpoint object at and beyond t=0 / t=1', () => {
    expect(interpolateColor(RED, BLUE, 0)).toBe(RED);
    expect(interpolateColor(RED, BLUE, -0.5)).toBe(RED); // out-of-range low clamps to a
    expect(interpolateColor(RED, BLUE, 1)).toBe(BLUE);
    expect(interpolateColor(RED, BLUE, 2)).toBe(BLUE); // out-of-range high clamps to b
  });

  // Monotonicity law: for an ACHROMATIC endpoint pair (BLACK→WHITE) OKLCH has
  // zero chroma, so lightness rises monotonically and every RGB channel is
  // non-decreasing in t. (Chromatic pairs rotate hue and are NOT channel-
  // monotonic, which is why this law is stated on the achromatic pair.)
  it('BLACK→WHITE is channel-monotonic non-decreasing across t', () => {
    let prev = interpolateColor(BLACK, WHITE, 0);
    for (let i = 1; i <= 20; i++) {
      const cur = interpolateColor(BLACK, WHITE, i / 20);
      expect(cur.r).toBeGreaterThanOrEqual(prev.r - 1e-9);
      expect(cur.g).toBeGreaterThanOrEqual(prev.g - 1e-9);
      expect(cur.b).toBeGreaterThanOrEqual(prev.b - 1e-9);
      prev = cur;
    }
  });
});

describe('sampleGradient', () => {
  it('handles 3 stops', () => {
    const threeStops: ColorStop[] = [
      { id: 'red', position: 0, color: RED },
      { id: 'white', position: 0.5, color: WHITE },
      { id: 'blue', position: 1, color: BLUE },
    ];
    const mid = sampleGradient(threeStops, 0.5);
    expect(mid.r).toBeCloseTo(1);
    expect(mid.g).toBeCloseTo(1);
    expect(mid.b).toBeCloseTo(1);
  });

  it('empty stops → opaque black (documented degenerate fallback)', () => {
    expect(sampleGradient([], 0.5)).toEqual({ r: 0, g: 0, b: 0, a: 1 });
  });

  it('clamps below the first stop / above the last stop position (offset stops)', () => {
    // Stops that do NOT span [0,1]: first at 0.25, last at 0.75.
    const offset: ColorStop[] = [
      { id: 'red', position: 0.25, color: RED },
      { id: 'blue', position: 0.75, color: BLUE },
    ];
    // t below the first stop position → first colour (flat plateau, no extrapolation).
    expect(sampleGradient(offset, 0.1)).toEqual(RED);
    // t above the last stop position → last colour.
    expect(sampleGradient(offset, 0.9)).toEqual(BLUE);
  });

  it('is monotonic across an achromatic BLACK→WHITE gradient', () => {
    const g: ColorStop[] = [
      { id: 'black', position: 0, color: BLACK },
      { id: 'white', position: 1, color: WHITE },
    ];
    let prev = sampleGradient(g, 0);
    for (let i = 1; i <= 20; i++) {
      const cur = sampleGradient(g, i / 20);
      expect(cur.r).toBeGreaterThanOrEqual(prev.r - 1e-9);
      prev = cur;
    }
  });
});
