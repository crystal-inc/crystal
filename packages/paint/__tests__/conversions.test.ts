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
  pixiTintToRgba,
  premultiplyRgba,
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

  describe('pixiTintToRgba', () => {
    it('is the exact inverse of rgbaToPixi for opaque colors', () => {
      // rgbaToPixi packs r/g/b into 24 bits and DROPS alpha — so the inverse
      // needs alpha supplied separately. The roundtrip preserves the RGB
      // channels exactly when alpha = 1.
      const original: RGBA = { r: 1, g: 0.5, b: 0, a: 1 };
      const tint = rgbaToPixi(original);
      const back = pixiTintToRgba(tint, 1);
      expect(rgbaClose(back, original, 1 / 255 + 1e-6)).toBe(true);
    });

    it('decodes RGB channels independently of alpha', () => {
      const red = pixiTintToRgba(0xff0000, 0.5);
      expect(red).toEqual({ r: 1, g: 0, b: 0, a: 0.5 });
      const green = pixiTintToRgba(0x00ff00, 1);
      expect(green).toEqual({ r: 0, g: 1, b: 0, a: 1 });
      const teal = pixiTintToRgba(0x008080, 0.25);
      expect(rgbaClose(teal, { r: 0, g: 128 / 255, b: 128 / 255, a: 0.25 })).toBe(true);
    });

    it('clamps alpha to [0, 1]', () => {
      expect(pixiTintToRgba(0xffffff, -0.5).a).toBe(0);
      expect(pixiTintToRgba(0xffffff, 2).a).toBe(1);
    });
  });

  describe('premultiplyRgba', () => {
    it('scales rgb channels by alpha, leaves alpha unchanged', () => {
      const c: RGBA = { r: 1, g: 0.5, b: 0.25, a: 0.5 };
      const p = premultiplyRgba(c);
      expect(rgbaClose(p, { r: 0.5, g: 0.25, b: 0.125, a: 0.5 })).toBe(true);
    });

    it('opaque input is a no-op', () => {
      const c: RGBA = { r: 0.7, g: 0.3, b: 0.1, a: 1 };
      expect(premultiplyRgba(c)).toEqual(c);
    });

    it('fully-transparent input zeroes the rgb channels', () => {
      const c: RGBA = { r: 1, g: 1, b: 1, a: 0 };
      expect(premultiplyRgba(c)).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    });

    it('does not mutate the input', () => {
      const c: RGBA = { r: 1, g: 0.5, b: 0.25, a: 0.5 };
      const frozen = { ...c };
      premultiplyRgba(c);
      expect(c).toEqual(frozen);
    });
  });
});
