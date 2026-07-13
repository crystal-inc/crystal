import { describe, it, expect } from 'vitest';
import { neutralHexToPenpot, penpotColorToNeutralHex } from '../../../src/convert/penpot/color';
import { InvalidPaintError } from '../../../src/paint';

describe('neutralHexToPenpot', () => {
  it('splits a 6-digit hex into fillColor with fillOpacity 1', () => {
    expect(neutralHexToPenpot('#ff0000')).toEqual({ fillColor: '#ff0000', fillOpacity: 1 });
  });

  it('expands #rgb shorthand to the same result as its 6-digit form', () => {
    expect(neutralHexToPenpot('#f00')).toEqual(neutralHexToPenpot('#ff0000'));
  });

  it('is case-insensitive and lowercases the output', () => {
    expect(neutralHexToPenpot('#00FF00')).toEqual({ fillColor: '#00ff00', fillOpacity: 1 });
  });

  it('reads the alpha pair from an 8-digit hex as fillOpacity', () => {
    const { fillColor, fillOpacity } = neutralHexToPenpot('#00000080');
    expect(fillColor).toBe('#000000');
    expect(fillOpacity).toBeCloseTo(0.5019, 3);
  });

  it('treats a fully-opaque 8-digit hex as fillOpacity 1', () => {
    expect(neutralHexToPenpot('#0000ffff')).toEqual({ fillColor: '#0000ff', fillOpacity: 1 });
  });

  it.each(['red', '#12', '#1234567', ''])('throws InvalidPaintError on %j', (bad) => {
    expect(() => neutralHexToPenpot(bad)).toThrow(InvalidPaintError);
  });
});

describe('penpotColorToNeutralHex', () => {
  it('returns the 6-digit hex unchanged when fully opaque', () => {
    expect(penpotColorToNeutralHex('#ff0000')).toBe('#ff0000');
    expect(penpotColorToNeutralHex('#00ff00', 1)).toBe('#00ff00');
  });

  it('appends the alpha pair when fillOpacity < 1 (0.5 → 0x80)', () => {
    expect(penpotColorToNeutralHex('#000000', 0.5)).toBe('#00000080');
  });

  it('normalizes #rgb shorthand and casing', () => {
    expect(penpotColorToNeutralHex('#F00')).toBe('#ff0000');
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
