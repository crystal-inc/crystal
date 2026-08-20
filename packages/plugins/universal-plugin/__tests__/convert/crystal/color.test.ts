import { describe, it, expect } from 'vitest';
import { crystalRGBAToHex, hexToCrystalRGBA } from '../../../src/convert/crystal/color';
import { InvalidPaintError } from '../../../src/paint';

describe('hexToCrystalRGBA', () => {
  it('parses a 6-digit hex into r/g/b with a = 1', () => {
    expect(hexToCrystalRGBA('#ff0000')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('expands #rgb shorthand to the same result as its 6-digit form', () => {
    expect(hexToCrystalRGBA('#f00')).toEqual(hexToCrystalRGBA('#ff0000'));
  });

  it('is case-insensitive', () => {
    expect(hexToCrystalRGBA('#00FF00')).toEqual({ r: 0, g: 1, b: 0, a: 1 });
  });

  it('maps a mid grey to ~0.5019 per channel', () => {
    const c = hexToCrystalRGBA('#808080');
    expect(c.r).toBeCloseTo(0.5019, 3);
    expect(c.g).toBeCloseTo(0.5019, 3);
    expect(c.b).toBeCloseTo(0.5019, 3);
    expect(c.a).toBe(1);
  });

  it('reads the alpha pair from an 8-digit hex into a', () => {
    const c = hexToCrystalRGBA('#00000080');
    expect(c.r).toBe(0);
    expect(c.g).toBe(0);
    expect(c.b).toBe(0);
    expect(c.a).toBeCloseTo(0.5019, 3);
  });

  it('treats a fully-opaque 8-digit hex as a = 1', () => {
    expect(hexToCrystalRGBA('#0000ffff')).toEqual({ r: 0, g: 0, b: 1, a: 1 });
  });

  it.each(['red', '#12', '#1234567', ''])('throws InvalidPaintError on %j', (bad) => {
    expect(() => hexToCrystalRGBA(bad)).toThrow(InvalidPaintError);
  });
});

describe('crystalRGBAToHex', () => {
  it('maps opaque r/g/b (0..1) to a 6-digit lowercase hex', () => {
    expect(crystalRGBAToHex({ r: 1, g: 0, b: 0, a: 1 })).toBe('#ff0000');
    expect(crystalRGBAToHex({ r: 0, g: 1, b: 0, a: 1 })).toBe('#00ff00');
    expect(crystalRGBAToHex({ r: 0, g: 0, b: 1, a: 1 })).toBe('#0000ff');
  });

  it('emits no alpha pair when a = 1', () => {
    expect(crystalRGBAToHex({ r: 0, g: 0, b: 0, a: 1 })).toBe('#000000');
  });

  it('appends the alpha pair when a < 1 (0.5019 → 0x80)', () => {
    expect(crystalRGBAToHex({ r: 0, g: 0, b: 0, a: 0x80 / 255 })).toBe('#00000080');
  });

  it('is the inverse of hexToCrystalRGBA for a clean opaque hex', () => {
    expect(crystalRGBAToHex(hexToCrystalRGBA('#3366cc'))).toBe('#3366cc');
  });

  it('round-trips an 8-digit hex through the alpha channel', () => {
    expect(crystalRGBAToHex(hexToCrystalRGBA('#00000080'))).toBe('#00000080');
  });
});
