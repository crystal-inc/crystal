import { describe, it, expect } from 'vitest';
import { fitBoundsToViewport } from '../../src/geometry/fitBounds';

const SCREEN = { width: 1000, height: 800 };

describe('fitBoundsToViewport', () => {
  it('centers and scales bounds to ~80% of screen by default', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const vp = fitBoundsToViewport(bounds, SCREEN);
    // Limiting axis is height (smaller dim of screen / bounds is 800/100=8 vs 1000/100=10).
    // scale = 800 * 0.8 / 100 = 6.4 — but capped by maxScale (default 2).
    expect(vp.scale).toBe(2);
    // World center is (50, 50). Screen center is (500, 400).
    expect(vp.x).toBe(500 - 50 * 2);
    expect(vp.y).toBe(400 - 50 * 2);
  });

  it('uses the limiting (smaller-fitting) axis when bounds are asymmetric', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 1000 }; // tall
    const vp = fitBoundsToViewport(bounds, SCREEN, { maxScale: 100 });
    // scaleX = 1000*0.8/100 = 8;  scaleY = 800*0.8/1000 = 0.64 → use 0.64 (limiting)
    expect(vp.scale).toBeCloseTo(0.64, 5);
  });

  it('caps at maxScale for tiny bounds', () => {
    const bounds = { x: 0, y: 0, width: 1, height: 1 };
    const vp = fitBoundsToViewport(bounds, SCREEN, { maxScale: 3 });
    expect(vp.scale).toBe(3);
  });

  it('clamps to minScale for huge bounds', () => {
    const bounds = { x: 0, y: 0, width: 1_000_000, height: 1_000_000 };
    const vp = fitBoundsToViewport(bounds, SCREEN, { minScale: 0.01 });
    expect(vp.scale).toBe(0.01);
  });

  it('handles zero-size bounds without NaN', () => {
    const bounds = { x: 50, y: 50, width: 0, height: 0 };
    const vp = fitBoundsToViewport(bounds, SCREEN);
    expect(Number.isFinite(vp.scale)).toBe(true);
    expect(Number.isFinite(vp.x)).toBe(true);
    expect(Number.isFinite(vp.y)).toBe(true);
    expect(vp.scale).toBe(2); // hits maxScale via clamp
  });

  it('respects custom fillRatio', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 };
    const vp = fitBoundsToViewport(bounds, SCREEN, {
      fillRatio: 0.5,
      maxScale: 100,
    });
    // scale = min(1000*0.5/100, 800*0.5/100) = min(5, 4) = 4
    expect(vp.scale).toBe(4);
  });
});
