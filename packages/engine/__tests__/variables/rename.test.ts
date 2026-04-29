import { describe, it, expect } from 'vitest';
import { rewriteRefsInVariableValue, rewriteExpression } from '../../src/variables/rename';
import type { AnyVariableValue } from '../../src/variables/types';

describe('rewriteExpression', () => {
  it.each([
    // Brace syntax rewrite
    ['{a.b} * 2', 'a.b', 'x.y', '{x.y} * 2'],
    // Dollar syntax rewrite
    ['$a.b * 2', 'a.b', 'x.y', '$x.y * 2'],
    // Both syntaxes in one expression
    ['$a.b * 2 + {a.b}', 'a.b', 'x.y', '$x.y * 2 + {x.y}'],
    // No match — returns same string
    ['plain', 'a', 'b', 'plain'],
    // Non-matching path — no change
    ['{other.path}', 'a.b', 'x.y', '{other.path}'],
    // Empty string
    ['', 'a', 'b', ''],
    // Multiple occurrences
    ['{a} + {a}', 'a', 'b', '{b} + {b}'],
  ])('rewriteExpression(%j, %j, %j) → %j', (expr, oldPath, newPath, expected) => {
    expect(rewriteExpression(expr, oldPath, newPath)).toBe(expected);
  });
});

describe('rewriteRefsInVariableValue', () => {
  describe('primitive token — dimension source', () => {
    it('rewrites matching brace reference in source', () => {
      const value: AnyVariableValue = { type: 'dimension', source: '{a.b}' };
      const result = rewriteRefsInVariableValue(value, 'a.b', 'x.y');
      expect(result).toEqual({ type: 'dimension', source: '{x.y}' });
    });

    it('rewrites matching dollar reference in source', () => {
      const value: AnyVariableValue = { type: 'dimension', source: '$a.b * 2' };
      const result = rewriteRefsInVariableValue(value, 'a.b', 'x.y');
      expect(result).toEqual({ type: 'dimension', source: '$x.y * 2' });
    });

    it('returns same reference when path does not match', () => {
      const value: AnyVariableValue = { type: 'dimension', source: '{other.path}' };
      const result = rewriteRefsInVariableValue(value, 'a.b', 'x.y');
      expect(result).toBe(value);
    });

    it('returns same reference for plain literal source', () => {
      const value: AnyVariableValue = { type: 'dimension', source: '16px' };
      const result = rewriteRefsInVariableValue(value, 'a.b', 'x.y');
      expect(result).toBe(value);
    });
  });

  describe('primitive color token with modifier', () => {
    it('rewrites source when color path matches', () => {
      const value: AnyVariableValue = {
        type: 'color',
        source: '{red}',
        modifier: { type: 'mix', value: '0.5', space: 'lch', color: '{accent}' },
      };
      const result = rewriteRefsInVariableValue(value, 'red', 'red-dark');
      expect(result).toEqual({
        type: 'color',
        source: '{red-dark}',
        modifier: { type: 'mix', value: '0.5', space: 'lch', color: '{accent}' },
      });
    });

    it('rewrites modifier.color when accent path matches', () => {
      const value: AnyVariableValue = {
        type: 'color',
        source: '{red}',
        modifier: { type: 'mix', value: '0.5', space: 'lch', color: '{accent}' },
      };
      const result = rewriteRefsInVariableValue(value, 'accent', 'accent-2');
      expect(result).toEqual({
        type: 'color',
        source: '{red}',
        modifier: { type: 'mix', value: '0.5', space: 'lch', color: '{accent-2}' },
      });
    });

    it('rewrites modifier.value when it is a reference', () => {
      const value: AnyVariableValue = {
        type: 'color',
        source: '{brand.primary}',
        modifier: { type: 'alpha', value: '{opacity.hover}', space: 'srgb' },
      };
      const result = rewriteRefsInVariableValue(value, 'opacity.hover', 'opacity.active');
      expect(result).toEqual({
        type: 'color',
        source: '{brand.primary}',
        modifier: { type: 'alpha', value: '{opacity.active}', space: 'srgb' },
      });
    });

    it('returns same reference when nothing matches in color with modifier', () => {
      const value: AnyVariableValue = {
        type: 'color',
        source: '{red}',
        modifier: { type: 'mix', value: '0.5', space: 'lch', color: '{accent}' },
      };
      const result = rewriteRefsInVariableValue(value, 'unrelated', 'other');
      expect(result).toBe(value);
    });
  });

  describe('composite typography token — parts', () => {
    it('rewrites only the matching part source', () => {
      const value: AnyVariableValue = {
        type: 'typography',
        parts: { fontFamily: '{font.body}', fontSize: '{font.lg}' },
      };
      const result = rewriteRefsInVariableValue(value, 'font.body', 'font.text');
      expect(result).toEqual({
        type: 'typography',
        parts: { fontFamily: '{font.text}', fontSize: '{font.lg}' },
      });
    });

    it('does not change unrelated parts', () => {
      const value: AnyVariableValue = {
        type: 'typography',
        parts: { fontFamily: '{font.body}', fontSize: '16px' },
      };
      const result = rewriteRefsInVariableValue(value, 'unrelated', 'other');
      expect(result).toBe(value);
    });

    it('returns same reference when nothing matches in parts', () => {
      const value: AnyVariableValue = {
        type: 'typography',
        parts: { fontFamily: 'Inter', fontSize: '14px' },
      };
      const result = rewriteRefsInVariableValue(value, 'font.body', 'font.text');
      expect(result).toBe(value);
    });
  });

  describe('composite token as reference (source form)', () => {
    it('rewrites typography source reference', () => {
      const value: AnyVariableValue = {
        type: 'typography',
        source: '{some.typo}',
      };
      const result = rewriteRefsInVariableValue(value, 'some.typo', 'some.typo-renamed');
      expect(result).toEqual({
        type: 'typography',
        source: '{some.typo-renamed}',
      });
    });
  });

  describe('composite boxShadow token — array of parts', () => {
    it('rewrites color reference in each shadow entry', () => {
      const value: AnyVariableValue = {
        type: 'boxShadow',
        parts: [
          { type: 'dropShadow', color: '{shadow.color}', x: '0', y: '4px', blur: '8px', spread: '0' },
          { type: 'dropShadow', color: '{shadow.color}', x: '0', y: '2px', blur: '4px', spread: '0' },
        ],
      };
      const result = rewriteRefsInVariableValue(value, 'shadow.color', 'shadow.dark');
      expect(result).toEqual({
        type: 'boxShadow',
        parts: [
          { type: 'dropShadow', color: '{shadow.dark}', x: '0', y: '4px', blur: '8px', spread: '0' },
          { type: 'dropShadow', color: '{shadow.dark}', x: '0', y: '2px', blur: '4px', spread: '0' },
        ],
      });
    });

    it('returns same reference when nothing matches in boxShadow parts', () => {
      const value: AnyVariableValue = {
        type: 'boxShadow',
        parts: [
          { type: 'dropShadow', color: '#000000', x: '0', y: '4px', blur: '8px', spread: '0' },
        ],
      };
      const result = rewriteRefsInVariableValue(value, 'shadow.color', 'shadow.dark');
      expect(result).toBe(value);
    });
  });

  describe('border token — parts', () => {
    it('rewrites color reference in border parts', () => {
      const value: AnyVariableValue = {
        type: 'border',
        parts: { color: '{border.color}', width: '1px', style: 'solid' },
      };
      const result = rewriteRefsInVariableValue(value, 'border.color', 'border.dark');
      expect(result).toEqual({
        type: 'border',
        parts: { color: '{border.dark}', width: '1px', style: 'solid' },
      });
    });
  });

  describe('identity stability', () => {
    it('returns exact same reference object when no refs are touched', () => {
      const value: AnyVariableValue = { type: 'string', source: 'Hello' };
      const result = rewriteRefsInVariableValue(value, 'a.b', 'x.y');
      expect(result).toBe(value);
    });

    it('returns a new object when a ref is rewritten', () => {
      const value: AnyVariableValue = { type: 'string', source: '{a.b}' };
      const result = rewriteRefsInVariableValue(value, 'a.b', 'x.y');
      expect(result).not.toBe(value);
      expect(result).toEqual({ type: 'string', source: '{x.y}' });
    });
  });
});
