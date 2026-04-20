import { describe, it, expect } from 'vitest';
import { interpolateColor, sampleGradient, type RGBA, type ColorStop } from '../src';

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };
const BLUE: RGBA = { r: 0, g: 0, b: 1, a: 1 };
const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

describe('interpolateColor', () => {
  it('returns start at t=0', () => {
    const r = interpolateColor(RED, BLUE, 0);
    expect(r.r).toBeCloseTo(1);
    expect(r.b).toBeCloseTo(0);
  });
  it('returns end at t=1', () => {
    const r = interpolateColor(RED, BLUE, 1);
    expect(r.r).toBeCloseTo(0);
    expect(r.b).toBeCloseTo(1);
  });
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
  it('interpolates alpha', () => {
    const a: RGBA = { r: 1, g: 0, b: 0, a: 0 };
    const b: RGBA = { r: 1, g: 0, b: 0, a: 1 };
    const r = interpolateColor(a, b, 0.5);
    expect(r.a).toBeCloseTo(0.5);
  });
});

describe('sampleGradient', () => {
  const stops: ColorStop[] = [
    { position: 0, color: RED },
    { position: 1, color: BLUE },
  ];
  it('samples start', () => {
    const r = sampleGradient(stops, 0);
    expect(r.r).toBeCloseTo(1);
    expect(r.b).toBeCloseTo(0);
  });
  it('samples end', () => {
    const r = sampleGradient(stops, 1);
    expect(r.r).toBeCloseTo(0);
    expect(r.b).toBeCloseTo(1);
  });
  it('samples a color strictly between endpoints at midpoint', () => {
    const r = sampleGradient(stops, 0.5);  // stops: [RED@0, BLUE@1]
    // Midpoint must have some red and some blue (not pure red, not pure blue).
    expect(r.r).toBeGreaterThan(0);
    expect(r.r).toBeLessThan(1);
    expect(r.b).toBeGreaterThan(0);
    expect(r.b).toBeLessThan(1);
    // Green channel stays low because neither endpoint has green.
    // OKLCH rotates hue through pink/violet, which may have small green — allow up to 0.5.
    expect(r.g).toBeLessThan(0.5);
  });
  it('clamps below 0', () => {
    const r = sampleGradient(stops, -0.5);
    expect(r.r).toBeCloseTo(1);
  });
  it('clamps above 1', () => {
    const r = sampleGradient(stops, 1.5);
    expect(r.b).toBeCloseTo(1);
  });
  it('handles 3 stops', () => {
    const threeStops: ColorStop[] = [
      { position: 0, color: RED },
      { position: 0.5, color: WHITE },
      { position: 1, color: BLUE },
    ];
    const mid = sampleGradient(threeStops, 0.5);
    expect(mid.r).toBeCloseTo(1);
    expect(mid.g).toBeCloseTo(1);
    expect(mid.b).toBeCloseTo(1);
  });
});
