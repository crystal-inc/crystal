import { describe, expect, it } from 'vitest';
import {
  rgbaToHex,
  rgbaToHex8,
  hexToRgba,
  rgbaToHsva,
  hsvaToRgba,
  rgbaToHsla,
  hslaToRgba,
  rgbaToPixi,
  rgbaToCss,
  cssToPixi,
  cssToRgba32,
} from '../src/conversions';
import type { RGBA } from '../src/types/rgba';

const close = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) < eps;
const rgbaClose = (a: RGBA, b: RGBA, eps = 1e-4) =>
  close(a.r, b.r, eps) && close(a.g, b.g, eps) && close(a.b, b.b, eps) && close(a.a, b.a, eps);

describe('hex conversions', () => {
  it('rgbaToHex returns 6-digit #RRGGBB', () => {
    expect(rgbaToHex({ r: 1, g: 0, b: 0, a: 1 })).toBe('#ff0000');
    expect(rgbaToHex({ r: 0, g: 0.5, b: 1, a: 0.5 })).toBe('#0080ff');
    expect(rgbaToHex({ r: 0, g: 0, b: 0, a: 1 })).toBe('#000000');
  });

  it('rgbaToHex8 appends alpha byte', () => {
    expect(rgbaToHex8({ r: 1, g: 0, b: 0, a: 1 })).toBe('#ff0000ff');
    expect(rgbaToHex8({ r: 1, g: 1, b: 1, a: 0.5 })).toBe('#ffffff80');
  });

  it('hexToRgba parses 3-, 6-, and 8-digit hex', () => {
    expect(rgbaClose(hexToRgba('#f00'), { r: 1, g: 0, b: 0, a: 1 })).toBe(true);
    expect(rgbaClose(hexToRgba('#ff0000'), { r: 1, g: 0, b: 0, a: 1 })).toBe(true);
    expect(rgbaClose(hexToRgba('#ff000080'), { r: 1, g: 0, b: 0, a: 128 / 255 })).toBe(true);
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

  it('pure red has h=0 s=1 v=1', () => {
    const { h, s, v } = rgbaToHsva({ r: 1, g: 0, b: 0, a: 1 });
    expect(close(h, 0)).toBe(true);
    expect(close(s, 1)).toBe(true);
    expect(close(v, 1)).toBe(true);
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

describe('output conversions', () => {
  it('rgbaToPixi packs into 0xRRGGBB', () => {
    expect(rgbaToPixi({ r: 1, g: 0, b: 0, a: 1 })).toBe(0xff0000);
    expect(rgbaToPixi({ r: 0, g: 1, b: 0, a: 1 })).toBe(0x00ff00);
    expect(rgbaToPixi({ r: 0, g: 0, b: 1, a: 1 })).toBe(0x0000ff);
  });

  it('rgbaToCss emits rgba() string', () => {
    expect(rgbaToCss({ r: 1, g: 0, b: 0, a: 0.5 })).toBe('rgba(255, 0, 0, 0.5)');
  });

  it('cssToPixi parses #hex and rgb()/rgba()', () => {
    expect(cssToPixi('#ff0000')).toBe(0xff0000);
    expect(cssToPixi('#f00')).toBe(0xff0000);
    expect(cssToPixi('rgb(255, 0, 0)')).toBe(0xff0000);
    expect(cssToPixi('rgba(0, 255, 0, 0.5)')).toBe(0x00ff00);
  });

  it('cssToPixi parses named colors via culori', () => {
    expect(cssToPixi('red')).toBe(0xff0000);
    expect(cssToPixi('black')).toBe(0x000000);
    expect(cssToPixi('cornflowerblue')).toBe(0x6495ed);
  });

  it('cssToPixi returns 0x000000 for invalid input', () => {
    expect(cssToPixi('not-a-color')).toBe(0x000000);
    expect(cssToPixi('')).toBe(0x000000);
  });

  it('cssToRgba32 packs 0xRRGGBBAA, defaulting alpha to opaque', () => {
    expect(cssToRgba32('#4f6ef7')).toBe(0x4f6ef7ff);
    expect(cssToRgba32('#f00')).toBe(0xff0000ff);
    expect(cssToRgba32('rgb(255, 0, 0)')).toBe(0xff0000ff);
    expect(cssToRgba32('cornflowerblue')).toBe(0x6495edff);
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
  it('rgbaToHex clamps out-of-[0,1] channels to the sRGB gamut', () => {
    // r > 1 → ff, g < 0 → 00, b = 1 → ff. Clean values (no 0.5 rounding ambiguity).
    expect(rgbaToHex({ r: 1.5, g: -0.5, b: 1, a: 1 })).toBe('#ff00ff');
    expect(rgbaToHex({ r: 2, g: -1, b: 0, a: 1 })).toBe('#ff0000');
  });

  it('rgbaToHex8 clamps colour AND alpha to [0,1]', () => {
    expect(rgbaToHex8({ r: 2, g: -1, b: 2, a: 5 })).toBe('#ff00ffff');
    expect(rgbaToHex8({ r: 1, g: 1, b: 1, a: -3 })).toBe('#ffffff00');
  });

  it('rgbaToPixi clamps out-of-range channels', () => {
    expect(rgbaToPixi({ r: 2, g: -1, b: 2, a: 1 })).toBe(0xff00ff);
    expect(rgbaToPixi({ r: -5, g: -5, b: -5, a: 1 })).toBe(0x000000);
  });

  it('rgbaToPixi rounds a mid-channel half UP (Math.round(127.5)=128=0x80)', () => {
    // 0.5 * 255 = 127.5 → Math.round → 128 → 0x80. Pins the rounding direction.
    expect(rgbaToPixi({ r: 0.5, g: 0, b: 0, a: 1 })).toBe(0x800000);
  });

  it('hexToRgba returns opaque black for an unparseable string', () => {
    expect(hexToRgba('#zzz')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    // The explicit alpha arg is honoured even on the not-a-colour fallback.
    expect(hexToRgba('nonsense', 0.25)).toEqual({ r: 0, g: 0, b: 0, a: 0.25 });
  });
});
