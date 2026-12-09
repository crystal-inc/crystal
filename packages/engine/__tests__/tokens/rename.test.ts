import { describe, it, expect } from 'vitest';
import {
  rewriteRefsInTokenValue,
  rewriteExpression,
} from '../../src/tokens/rename';
import type { TokenValue } from '../../src/tokens/types';

describe('rewriteExpression', () => {
  it('rewrites exact references in both syntaxes', () => {
    const cases = [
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
    ] as const;
    for (const [expression, from, to, expected] of cases) {
      expect(rewriteExpression(expression, from, to), expression).toBe(
        expected,
      );
    }
  });
});

describe('rewriteRefsInTokenValue', () => {
  describe('primitive token — dimension source', () => {
    it('rewrites matching brace reference in source', () => {
      const value: TokenValue = { type: 'dimension', source: '{a.b}' };
      const result = rewriteRefsInTokenValue(value, 'a.b', 'x.y');
      expect(result).toEqual({ type: 'dimension', source: '{x.y}' });
    });

    it('rewrites matching dollar reference in source', () => {
      const value: TokenValue = { type: 'dimension', source: '$a.b * 2' };
      const result = rewriteRefsInTokenValue(value, 'a.b', 'x.y');
      expect(result).toEqual({ type: 'dimension', source: '$x.y * 2' });
    });

    it('returns same reference when path does not match', () => {
      const value: TokenValue = { type: 'dimension', source: '{other.path}' };
      const result = rewriteRefsInTokenValue(value, 'a.b', 'x.y');
      expect(result).toBe(value);
    });

    it('returns same reference for plain literal source', () => {
      const value: TokenValue = { type: 'dimension', source: '16px' };
      const result = rewriteRefsInTokenValue(value, 'a.b', 'x.y');
      expect(result).toBe(value);
    });
  });

  describe('primitive color token with modifier', () => {
    it('rewrites source when color path matches', () => {
      const value: TokenValue = {
        type: 'color',
        source: '{red}',
        modifier: {
          type: 'mix',
          value: '0.5',
          space: 'lch',
          color: '{accent}',
        },
      };
      const result = rewriteRefsInTokenValue(value, 'red', 'red-dark');
      expect(result).toEqual({
        type: 'color',
        source: '{red-dark}',
        modifier: {
          type: 'mix',
          value: '0.5',
          space: 'lch',
          color: '{accent}',
        },
      });
    });

    it('rewrites modifier.color when accent path matches', () => {
      const value: TokenValue = {
        type: 'color',
        source: '{red}',
        modifier: {
          type: 'mix',
          value: '0.5',
          space: 'lch',
          color: '{accent}',
        },
      };
      const result = rewriteRefsInTokenValue(value, 'accent', 'accent-2');
      expect(result).toEqual({
        type: 'color',
        source: '{red}',
        modifier: {
          type: 'mix',
          value: '0.5',
          space: 'lch',
          color: '{accent-2}',
        },
      });
    });

    it('rewrites modifier.value when it is a reference', () => {
      const value: TokenValue = {
        type: 'color',
        source: '{brand.primary}',
        modifier: { type: 'alpha', value: '{opacity.hover}', space: 'srgb' },
      };
      const result = rewriteRefsInTokenValue(
        value,
        'opacity.hover',
        'opacity.active',
      );
      expect(result).toEqual({
        type: 'color',
        source: '{brand.primary}',
        modifier: { type: 'alpha', value: '{opacity.active}', space: 'srgb' },
      });
    });

    it('returns same reference when nothing matches in color with modifier', () => {
      const value: TokenValue = {
        type: 'color',
        source: '{red}',
        modifier: {
          type: 'mix',
          value: '0.5',
          space: 'lch',
          color: '{accent}',
        },
      };
      const result = rewriteRefsInTokenValue(value, 'unrelated', 'other');
      expect(result).toBe(value);
    });
  });

  describe('composite typography token — parts', () => {
    it('rewrites only the matching part source', () => {
      const value: TokenValue = {
        type: 'typography',
        parts: { fontFamily: '{font.body}', fontSize: '{font.lg}' },
      };
      const result = rewriteRefsInTokenValue(value, 'font.body', 'font.text');
      expect(result).toEqual({
        type: 'typography',
        parts: { fontFamily: '{font.text}', fontSize: '{font.lg}' },
      });
    });

    it('does not change unrelated parts', () => {
      const value: TokenValue = {
        type: 'typography',
        parts: { fontFamily: '{font.body}', fontSize: '16px' },
      };
      const result = rewriteRefsInTokenValue(value, 'unrelated', 'other');
      expect(result).toBe(value);
    });

    it('returns same reference when nothing matches in parts', () => {
      const value: TokenValue = {
        type: 'typography',
        parts: { fontFamily: 'Inter', fontSize: '14px' },
      };
      const result = rewriteRefsInTokenValue(value, 'font.body', 'font.text');
      expect(result).toBe(value);
    });
  });

  describe('composite token as reference (source form)', () => {
    it('rewrites typography source reference', () => {
      const value: TokenValue = {
        type: 'typography',
        source: '{some.typo}',
      };
      const result = rewriteRefsInTokenValue(
        value,
        'some.typo',
        'some.typo-renamed',
      );
      expect(result).toEqual({
        type: 'typography',
        source: '{some.typo-renamed}',
      });
    });
  });

  describe('composite effect token', () => {
    it('rewrites a color reference in an effect', () => {
      const value: TokenValue = {
        type: 'effect',
        parts: {
          type: 'dropShadow',
          color: '{shadow.color}',
          x: '0',
          y: '4px',
          radius: '8px',
          spread: '0',
        },
      };
      expect(
        rewriteRefsInTokenValue(value, 'shadow.color', 'shadow.dark'),
      ).toEqual({
        type: 'effect',
        parts: {
          type: 'dropShadow',
          color: '{shadow.dark}',
          x: '0',
          y: '4px',
          radius: '8px',
          spread: '0',
        },
      });
    });
    it('returns the same reference when no effect source matches', () => {
      const value: TokenValue = {
        type: 'effect',
        parts: { type: 'blur', radius: '8px' },
      };
      expect(
        rewriteRefsInTokenValue(value, 'shadow.color', 'shadow.dark'),
      ).toBe(value);
    });
  });

  describe('border token — parts', () => {
    it('rewrites color reference in border parts', () => {
      const value: TokenValue = {
        type: 'stroke',
        parts: { color: '{border.color}', width: '1px', style: 'solid' },
      };
      const result = rewriteRefsInTokenValue(
        value,
        'border.color',
        'border.dark',
      );
      expect(result).toEqual({
        type: 'stroke',
        parts: { color: '{border.dark}', width: '1px', style: 'solid' },
      });
    });
  });

  describe('identity stability', () => {
    it('returns exact same reference object when no refs are touched', () => {
      const value: TokenValue = { type: 'fontFamily', source: 'Hello' };
      const result = rewriteRefsInTokenValue(value, 'a.b', 'x.y');
      expect(result).toBe(value);
    });

    it('returns a new object when a ref is rewritten', () => {
      const value: TokenValue = { type: 'fontFamily', source: '{a.b}' };
      const result = rewriteRefsInTokenValue(value, 'a.b', 'x.y');
      expect(result).not.toBe(value);
      expect(result).toEqual({ type: 'fontFamily', source: '{x.y}' });
    });
  });
});
