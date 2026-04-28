import { describe, it, expect } from 'vitest';
import { parseLiteral } from '../../../src/variables/source/literalParsers';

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
        type: 'color', rgba: { r: 1, g: 0, b: 0, a: 1 },
      });
    });

    it('parses hex without alpha', () => {
      const r = parseLiteral('#ff0000', 'color');
      expect(r?.type).toBe('color');
    });

    it('returns null for invalid color', () => {
      expect(parseLiteral('notacolor', 'color')).toBeNull();
    });
  });

  describe('boolean', () => {
    it('parses "true"', () => {
      expect(parseLiteral('true', 'boolean')).toEqual({ type: 'boolean', value: true });
    });

    it('parses "false" case-insensitive', () => {
      expect(parseLiteral('FALSE', 'boolean')).toEqual({ type: 'boolean', value: false });
    });

    it('returns null for non-boolean string', () => {
      expect(parseLiteral('yes', 'boolean')).toBeNull();
    });
  });

  describe('string', () => {
    it('passes through', () => {
      expect(parseLiteral('Hello world', 'string')).toEqual({
        type: 'string', value: 'Hello world',
      });
    });
  });

  describe('fontWeight', () => {
    it('numeric', () => {
      expect(parseLiteral('600', 'fontWeight')).toEqual({ type: 'fontWeight', value: 600 });
    });

    it('keyword', () => {
      expect(parseLiteral('bold', 'fontWeight')).toEqual({ type: 'fontWeight', value: 700 });
    });

    it('keyword case-insensitive', () => {
      expect(parseLiteral('Bold', 'fontWeight')).toEqual({ type: 'fontWeight', value: 700 });
    });
  });
});
