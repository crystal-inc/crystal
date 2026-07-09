import { describe, it, expect } from 'vitest';
import { figmaRGBToHex, hexToFigmaRGB } from '../../../src/convert/figma/color';
import { InvalidPaintError } from '../../../src/paint';

describe('hexToFigmaRGB', () => {
  it('parses a 6-digit hex into r/g/b with opacity 1', () => {
    expect(hexToFigmaRGB('#ff0000')).toEqual({ color: { r: 1, g: 0, b: 0 }, opacity: 1 });
  });

  it('expands #rgb shorthand to the same result as its 6-digit form', () => {
    expect(hexToFigmaRGB('#f00')).toEqual(hexToFigmaRGB('#ff0000'));
  });

  it('is case-insensitive', () => {
    expect(hexToFigmaRGB('#00FF00')).toEqual({ color: { r: 0, g: 1, b: 0 }, opacity: 1 });
  });

  it('maps a mid grey to ~0.5019 per channel', () => {
    const { color, opacity } = hexToFigmaRGB('#808080');
    expect(color.r).toBeCloseTo(0.5019, 3);
    expect(color.g).toBeCloseTo(0.5019, 3);
    expect(color.b).toBeCloseTo(0.5019, 3);
    expect(opacity).toBe(1);
  });

  it('reads the alpha pair from an 8-digit hex as opacity', () => {
    const { color, opacity } = hexToFigmaRGB('#00000080');
    expect(color).toEqual({ r: 0, g: 0, b: 0 });
    expect(opacity).toBeCloseTo(0.5019, 3);
  });

  it('treats a fully-opaque 8-digit hex as opacity 1', () => {
    expect(hexToFigmaRGB('#0000ffff')).toEqual({ color: { r: 0, g: 0, b: 1 }, opacity: 1 });
  });

  it.each(['red', '#12', '#1234567', ''])('throws InvalidPaintError on %j', (bad) => {
    expect(() => hexToFigmaRGB(bad)).toThrow(InvalidPaintError);
  });
});

describe('figmaRGBToHex', () => {
  it('maps opaque r/g/b (0..1) to a 6-digit lowercase hex', () => {
    expect(figmaRGBToHex({ r: 1, g: 0, b: 0 })).toBe('#ff0000');
    expect(figmaRGBToHex({ r: 0, g: 1, b: 0 })).toBe('#00ff00');
    expect(figmaRGBToHex({ r: 0, g: 0, b: 1 })).toBe('#0000ff');
  });

  it('defaults opacity to 1 → no alpha pair', () => {
    expect(figmaRGBToHex({ r: 0, g: 0, b: 0 })).toBe('#000000');
  });

  it('appends the alpha pair when opacity < 1 (0.5 → 0x80)', () => {
    expect(figmaRGBToHex({ r: 0, g: 0, b: 0 }, 0.5)).toBe('#00000080');
  });

  it('is the inverse of hexToFigmaRGB for a clean opaque hex', () => {
    const { color } = hexToFigmaRGB('#3366cc');
    expect(figmaRGBToHex(color)).toBe('#3366cc');
  });

  it('round-trips an 8-digit hex through the opacity channel', () => {
    const { color, opacity } = hexToFigmaRGB('#00000080');
    expect(figmaRGBToHex(color, opacity)).toBe('#00000080');
  });
});
