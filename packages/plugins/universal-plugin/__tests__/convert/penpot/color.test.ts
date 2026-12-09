import { describe, it, expect } from 'vitest';
import {
  neutralHexToPenpot,
  penpotColorToNeutralHex,
} from '../../../src/convert/penpot/color';
import { InvalidPaintError } from '../../../src/paint';

describe('neutralHexToPenpot', () => {
  it('normalizes opaque hex, shorthand, and uppercase input', () => {
    const red = { fillColor: '#ff0000', fillOpacity: 1 };
    expect(neutralHexToPenpot('#ff0000')).toEqual(red);
    expect(neutralHexToPenpot('#f00')).toEqual(red);
    expect(neutralHexToPenpot('#00FF00')).toEqual({
      fillColor: '#00ff00',
      fillOpacity: 1,
    });
    expect(neutralHexToPenpot('#0000ffff')).toEqual({
      fillColor: '#0000ff',
      fillOpacity: 1,
    });
  });

  it('reads the alpha pair from an 8-digit hex as fillOpacity', () => {
    const { fillColor, fillOpacity } = neutralHexToPenpot('#00000080');
    expect(fillColor).toBe('#000000');
    expect(fillOpacity).toBeCloseTo(0.5019, 3);
  });

  it('rejects invalid hex colors', () => {
    for (const bad of ['red', '#12', '#1234567', '']) {
      expect(() => neutralHexToPenpot(bad), JSON.stringify(bad)).toThrow(
        InvalidPaintError,
      );
    }
  });
});

describe('penpotColorToNeutralHex', () => {
  it('emits normalized 6-digit hex when fully opaque', () => {
    expect(penpotColorToNeutralHex('#ff0000')).toBe('#ff0000');
    expect(penpotColorToNeutralHex('#00ff00', 1)).toBe('#00ff00');
    expect(penpotColorToNeutralHex('#F00')).toBe('#ff0000');
  });

  it('appends the alpha pair when fillOpacity < 1 (0.5 → 0x80)', () => {
    expect(penpotColorToNeutralHex('#000000', 0.5)).toBe('#00000080');
  });

  it('is the inverse of neutralHexToPenpot for a clean opaque hex', () => {
    const { fillColor, fillOpacity } = neutralHexToPenpot('#3366cc');
    expect(penpotColorToNeutralHex(fillColor, fillOpacity)).toBe('#3366cc');
  });

  it('round-trips an 8-digit hex through the fillOpacity channel', () => {
    const { fillColor, fillOpacity } = neutralHexToPenpot('#00000080');
    expect(penpotColorToNeutralHex(fillColor, fillOpacity)).toBe('#00000080');
  });
});
