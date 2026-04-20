import { describe, expect, it } from 'vitest';
import { rgbaToOklch, oklchToRgba } from '../src/conversions/oklch';
import type { RGBA } from '../src/types/rgba';

const close = (a: number, b: number, eps = 1e-3) => Math.abs(a - b) < eps;

describe('oklch conversions', () => {
  it('rgbaToOklch returns {l, c, h, a}', () => {
    const oklch = rgbaToOklch({ r: 1, g: 0, b: 0, a: 1 });
    expect(oklch.l).toBeGreaterThan(0);
    expect(oklch.c).toBeGreaterThan(0);
    expect(typeof oklch.h).toBe('number');
    expect(oklch.a).toBe(1);
  });

  it('round-trips RGBA -> OKLCH -> RGBA', () => {
    const colors: RGBA[] = [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0.4, g: 0.7, b: 0.2, a: 0.8 },
      { r: 0, g: 0, b: 0, a: 1 },
    ];
    for (const c of colors) {
      const back = oklchToRgba(rgbaToOklch(c));
      expect(close(back.r, c.r)).toBe(true);
      expect(close(back.g, c.g)).toBe(true);
      expect(close(back.b, c.b)).toBe(true);
      expect(close(back.a, c.a)).toBe(true);
    }
  });
});
