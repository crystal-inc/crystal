import { describe, expect, it } from 'vitest';
import {
  rgbaToHex,
  rgbaToHex8,
  hexToRgba,
  rgbaToHsva,
  hsvaToRgba,
  rgbaToHsla,
  hslaToRgba,
  rgbaToCss,
  cssToRgb24,
  cssToRgba32,
  cssToRgba,
} from '../src/conversions';
import { oklchToRgba, rgbaToOklch } from '../src/conversions/oklch';
import type { RGBA } from '../src/types/rgba';

const close = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) < eps;
const rgbaClose = (a: RGBA, b: RGBA, eps = 1e-4) =>
  close(a.r, b.r, eps) &&
  close(a.g, b.g, eps) &&
  close(a.b, b.b, eps) &&
  close(a.a, b.a, eps);

describe('hex conversions', () => {
  it('hexToRgba parses 3-, 6-, and 8-digit hex', () => {
    expect(rgbaClose(hexToRgba('#f00'), { r: 1, g: 0, b: 0, a: 1 })).toBe(true);
    expect(rgbaClose(hexToRgba('#ff0000'), { r: 1, g: 0, b: 0, a: 1 })).toBe(
      true,
    );
    expect(
      rgbaClose(hexToRgba('#ff000080'), { r: 1, g: 0, b: 0, a: 128 / 255 }),
    ).toBe(true);
  });

  it('round-trips RGBA -> hex -> RGBA', () => {
    const colors: RGBA[] = [
      { r: 0, g: 0, b: 0, a: 1 },
      { r: 1, g: 1, b: 1, a: 1 },
      { r: 0.5, g: 0.25, b: 0.75, a: 1 },
    ];
    for (const c of colors) {
      const back = hexToRgba(rgbaToHex(c));
      expect(rgbaClose(back, c, 1 / 255)).toBe(true);
    }
  });
});

describe('hsv conversions', () => {
  it('round-trips RGBA -> HSVA -> RGBA', () => {
    const colors: RGBA[] = [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0, g: 1, b: 0, a: 1 },
      { r: 0, g: 0, b: 1, a: 1 },
      { r: 0.3, g: 0.6, b: 0.9, a: 0.5 },
    ];
    for (const c of colors) {
      const back = hsvaToRgba(rgbaToHsva(c));
      expect(rgbaClose(back, c)).toBe(true);
    }
  });
});

describe('hsl conversions', () => {
  it('round-trips RGBA -> HSLA -> RGBA', () => {
    const colors: RGBA[] = [
      { r: 0.2, g: 0.4, b: 0.8, a: 1 },
      { r: 0.9, g: 0.1, b: 0.3, a: 1 },
    ];
    for (const c of colors) {
      const back = hslaToRgba(rgbaToHsla(c));
      expect(rgbaClose(back, c)).toBe(true);
    }
  });
});

describe('oklch conversions', () => {
  it('round-trips RGBA -> OKLCH -> RGBA', () => {
    const colors: RGBA[] = [
      { r: 1, g: 0, b: 0, a: 1 },
      { r: 0.4, g: 0.7, b: 0.2, a: 0.8 },
      { r: 0, g: 0, b: 0, a: 1 },
    ];
    for (const color of colors) {
      expect(rgbaClose(oklchToRgba(rgbaToOklch(color)), color, 1e-3)).toBe(
        true,
      );
    }
  });
});

describe('output conversions', () => {
  it('rgbaToCss emits rgba() string', () => {
    expect(rgbaToCss({ r: 1, g: 0, b: 0, a: 0.5 })).toBe(
      'rgba(255, 0, 0, 0.5)',
    );
  });

  it('cssToRgb24 parses named colors via culori', () => {
    expect(cssToRgb24('red')).toBe(0xff0000);
    expect(cssToRgb24('black')).toBe(0x000000);
    expect(cssToRgb24('cornflowerblue')).toBe(0x6495ed);
  });

  it('cssToRgb24 returns 0x000000 for invalid input', () => {
    expect(cssToRgb24('not-a-color')).toBe(0x000000);
    expect(cssToRgb24('')).toBe(0x000000);
  });

  it('cssToRgba32 carries the alpha channel through', () => {
    expect(cssToRgba32('#4f6ef780')).toBe(0x4f6ef780);
    expect(cssToRgba32('rgba(79, 110, 247, 0.6)')).toBe(0x4f6ef799);
    expect(cssToRgba32('rgba(0, 0, 0, 0)')).toBe(0x00000000);
  });

  it('cssToRgba32 returns opaque black for invalid input', () => {
    expect(cssToRgba32('not-a-color')).toBe(0x000000ff);
    expect(cssToRgba32('')).toBe(0x000000ff);
  });
});

// First-principles edge coverage: the conversion outputs are gamut-clamped
// (clamp01) and byte-rounded (Math.round(v*255)). Neither the clamp nor the
// half-up rounding boundary was exercised by the happy-path tests above.
describe('gamut clamping + rounding (edge cases)', () => {
  it('rgbaToHex8 clamps colour AND alpha to [0,1]', () => {
    expect(rgbaToHex8({ r: 2, g: -1, b: 2, a: 5 })).toBe('#ff00ffff');
    expect(rgbaToHex8({ r: 1, g: 1, b: 1, a: -3 })).toBe('#ffffff00');
  });

  it('hexToRgba returns opaque black for an unparseable string', () => {
    expect(hexToRgba('#zzz')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    // The explicit alpha arg is honoured even on the not-a-colour fallback.
    expect(hexToRgba('nonsense', 0.25)).toEqual({ r: 0, g: 0, b: 0, a: 0.25 });
  });

  it('cssToRgba clamps a wide-gamut color into 0..1 per channel', () => {
    // Tailwind red-400: its red channel is 1.0056 in unclamped sRGB.
    const color = cssToRgba('oklch(70.4% 0.191 22.216)')!;
    expect(color.r).toBe(1);
    for (const channel of [color.g, color.b, color.a]) {
      expect(channel).toBeGreaterThanOrEqual(0);
      expect(channel).toBeLessThanOrEqual(1);
    }
    expect(cssToRgba('color(display-p3 0 1 0)')).toMatchObject({ r: 0, g: 1 });
    expect(hexToRgba('oklch(70.4% 0.191 22.216)').r).toBe(1);
  });
});

describe('malformed colour strings', () => {
  // culori's parser throws on some malformed text instead of returning
  // undefined; every string conversion must answer "not a colour" instead.
  it.each(['blr(4px)'])('%s is not a colour, never an exception', (text) => {
    expect(cssToRgba(text)).toBeUndefined();
    expect(hexToRgba(text)).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(cssToRgb24(text)).toBe(0x000000);
    expect(cssToRgba32(text)).toBe(0x000000ff);
  });
});
