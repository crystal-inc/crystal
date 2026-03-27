import { describe, it, expect } from 'vitest';
import {
  rgbaToHex, rgbaToHex8, hexToRgba, rgbaToHsva, hsvaToRgba,
  rgbaToHsla, hslaToRgba, rgbaToPixi, rgbaToCss,
} from '../../src/color/conversions';
import type { RGBA } from '../../src/color/types';

describe('rgbaToHex', () => {
  it('converts white', () => { expect(rgbaToHex({ r: 1, g: 1, b: 1, a: 1 })).toBe('#ffffff'); });
  it('converts black', () => { expect(rgbaToHex({ r: 0, g: 0, b: 0, a: 1 })).toBe('#000000'); });
  it('converts mid-gray', () => { expect(rgbaToHex({ r: 0.5, g: 0.5, b: 0.5, a: 1 })).toBe('#808080'); });
  it('converts red', () => { expect(rgbaToHex({ r: 1, g: 0, b: 0, a: 0.5 })).toBe('#ff0000'); });
  it('ignores alpha', () => { expect(rgbaToHex({ r: 1, g: 1, b: 1, a: 0 })).toBe('#ffffff'); });
});

describe('rgbaToHex8', () => {
  it('includes alpha', () => { expect(rgbaToHex8({ r: 1, g: 0, b: 0, a: 0.5 })).toBe('#ff000080'); });
  it('full opacity', () => { expect(rgbaToHex8({ r: 0, g: 0, b: 0, a: 1 })).toBe('#000000ff'); });
});

describe('hexToRgba', () => {
  it('parses 6-digit hex', () => { const r = hexToRgba('#ff0000'); expect(r.r).toBeCloseTo(1); expect(r.g).toBeCloseTo(0); expect(r.b).toBeCloseTo(0); expect(r.a).toBe(1); });
  it('parses 3-digit hex', () => { const r = hexToRgba('#f00'); expect(r.r).toBeCloseTo(1); expect(r.g).toBeCloseTo(0); });
  it('parses 8-digit hex with alpha', () => { const r = hexToRgba('#ff000080'); expect(r.r).toBeCloseTo(1); expect(r.a).toBeCloseTo(0.502, 2); });
  it('accepts custom alpha override', () => { const r = hexToRgba('#ff0000', 0.5); expect(r.a).toBe(0.5); });
  it('case insensitive', () => { const r = hexToRgba('#FF0000'); expect(r.r).toBeCloseTo(1); });
});

describe('rgbaToHsva / hsvaToRgba', () => {
  it('round-trips red', () => { const red: RGBA = { r: 1, g: 0, b: 0, a: 1 }; const hsva = rgbaToHsva(red); expect(hsva.h).toBeCloseTo(0); expect(hsva.s).toBeCloseTo(1); expect(hsva.v).toBeCloseTo(1); const back = hsvaToRgba(hsva); expect(back.r).toBeCloseTo(1); expect(back.g).toBeCloseTo(0); });
  it('round-trips green', () => { const green: RGBA = { r: 0, g: 1, b: 0, a: 1 }; const hsva = rgbaToHsva(green); expect(hsva.h).toBeCloseTo(120); const back = hsvaToRgba(hsva); expect(back.g).toBeCloseTo(1); });
  it('handles gray (zero saturation)', () => { const gray: RGBA = { r: 0.5, g: 0.5, b: 0.5, a: 1 }; const hsva = rgbaToHsva(gray); expect(hsva.s).toBeCloseTo(0); expect(hsva.v).toBeCloseTo(0.5); });
  it('preserves alpha', () => { const rgba: RGBA = { r: 1, g: 0, b: 0, a: 0.3 }; const hsva = rgbaToHsva(rgba); expect(hsva.a).toBe(0.3); const back = hsvaToRgba(hsva); expect(back.a).toBe(0.3); });
});

describe('rgbaToHsla / hslaToRgba', () => {
  it('round-trips blue', () => { const blue: RGBA = { r: 0, g: 0, b: 1, a: 1 }; const hsla = rgbaToHsla(blue); expect(hsla.h).toBeCloseTo(240); expect(hsla.s).toBeCloseTo(1); expect(hsla.l).toBeCloseTo(0.5); const back = hslaToRgba(hsla); expect(back.b).toBeCloseTo(1); expect(back.r).toBeCloseTo(0); });
  it('handles white', () => { const white: RGBA = { r: 1, g: 1, b: 1, a: 1 }; const hsla = rgbaToHsla(white); expect(hsla.l).toBeCloseTo(1); expect(hsla.s).toBeCloseTo(0); });
});

describe('rgbaToPixi', () => {
  it('converts to 0xRRGGBB number', () => { expect(rgbaToPixi({ r: 1, g: 0, b: 0, a: 1 })).toBe(0xff0000); });
  it('converts white', () => { expect(rgbaToPixi({ r: 1, g: 1, b: 1, a: 1 })).toBe(0xffffff); });
  it('converts black', () => { expect(rgbaToPixi({ r: 0, g: 0, b: 0, a: 1 })).toBe(0x000000); });
});

describe('rgbaToCss', () => {
  it('formats rgba string', () => { expect(rgbaToCss({ r: 1, g: 0, b: 0, a: 0.5 })).toBe('rgba(255, 0, 0, 0.5)'); });
  it('rounds values', () => { expect(rgbaToCss({ r: 0.502, g: 0.502, b: 0.502, a: 1 })).toBe('rgba(128, 128, 128, 1)'); });
});
