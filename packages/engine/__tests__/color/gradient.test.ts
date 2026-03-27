import { describe, it, expect } from 'vitest';
import { interpolateColor, sampleGradient } from '../../src/color/gradient';
import type { RGBA, ColorStop } from '../../src/color/types';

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
  it('returns midpoint at t=0.5', () => {
    const r = interpolateColor(BLACK, WHITE, 0.5);
    expect(r.r).toBeCloseTo(0.5);
    expect(r.g).toBeCloseTo(0.5);
    expect(r.b).toBeCloseTo(0.5);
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
  it('samples midpoint', () => {
    const r = sampleGradient(stops, 0.5);
    expect(r.r).toBeCloseTo(0.5);
    expect(r.b).toBeCloseTo(0.5);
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
