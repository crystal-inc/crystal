import { describe, it, expect } from 'vitest';
import {
  formatNumberLiteral,
  parseLiteral,
} from '../../../src/tokens/source/literalParsers';

describe('parseLiteral', () => {
  describe('dimension family', () => {
    it.each([
      ['16', { type: 'dimension', value: 16, unit: null }],
      ['16px', { type: 'dimension', value: 16, unit: 'px' }],
      ['1.5rem', { type: 'dimension', value: 1.5, unit: 'rem' }],
      ['100%', { type: 'dimension', value: 100, unit: '%' }],
    ])('parses "%s"', (input, expected) => {
      expect(parseLiteral(input, 'dimension')).toEqual(expected);
    });
  });

  describe('color', () => {
    it('parses hex8', () => {
      expect(parseLiteral('#ff0000ff', 'color')).toEqual({
        type: 'color',
        rgba: { r: 1, g: 0, b: 0, a: 1 },
      });
    });

    it('returns null for invalid color', () => {
      expect(parseLiteral('notacolor', 'color')).toBeNull();
    });
  });

  describe('boolean', () => {
    it('parses "true"', () => {
      expect(parseLiteral('true', 'boolean')).toEqual({
        type: 'boolean',
        value: true,
      });
    });

    it('parses "false" case-insensitive', () => {
      expect(parseLiteral('FALSE', 'boolean')).toEqual({
        type: 'boolean',
        value: false,
      });
    });

    it('returns null for non-boolean string', () => {
      expect(parseLiteral('yes', 'boolean')).toBeNull();
    });
  });

  describe('keyword', () => {
    it('passes through', () => {
      expect(parseLiteral('Hello world', 'keyword')).toEqual({
        type: 'string',
        value: 'Hello world',
      });
    });
  });

  it('reads a wide-gamut oklch colour as a valid 0..1 RGBA', () => {
    const parsed = parseLiteral('oklch(70.4% 0.191 22.216)', 'color');
    expect(parsed).toMatchObject({ type: 'color', rgba: { r: 1 } });
  });

  describe('fontWeight', () => {
    it('numeric', () => {
      expect(parseLiteral('600', 'fontWeight')).toEqual({
        type: 'fontWeight',
        value: 600,
      });
    });

    it('keyword case-insensitive', () => {
      expect(parseLiteral('Bold', 'fontWeight')).toEqual({
        type: 'fontWeight',
        value: 700,
      });
    });

    it('reads a spaced weight name the way font tools write it', () => {
      expect(parseLiteral('Semi Bold', 'fontWeight')).toEqual({
        type: 'fontWeight',
        value: 600,
      });
    });
  });
});

describe('formatNumberLiteral', () => {
  it('round-trips a value small enough that String would go exponential', () => {
    // A percent field divides by a hundred, so 0.00001 typed by a user arrives
    // here as 1e-7, which `String` writes with an exponent the dimension
    // grammar has no rule for, so the edit that produced it would be rejected.
    const text = formatNumberLiteral(0.00001 / 100);

    expect(text).not.toMatch(/e/i);
    expect(parseLiteral(text, 'opacity')).toEqual({
      type: 'dimension',
      value: 1e-7,
      unit: null,
    });
  });

  it('leaves an ordinary number exactly as it reads', () => {
    // Anything the plain conversion already writes without an exponent must
    // come back unchanged: a formatter that reshaped 0.5 into 0.50000 would
    // put noise into every document it touched.
    for (const value of [0, 1, 0.5, 0.01, 100, 1234567.89, -0.25]) {
      expect(formatNumberLiteral(value)).toBe(String(value));
    }
  });
});
