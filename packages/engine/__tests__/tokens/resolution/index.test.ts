import { describe, it, expect } from 'vitest';
import {
  resolveTokenValue as resolveTokenValueResult,
  resolveFromContext as resolveFromContextResult,
  resolveCompositeTokenValue as resolveCompositeTokenValueResult,
} from '../../../src/tokens/resolution';
import type {
  Token,
  TypographyParts,
  EffectPart,
  StrokeParts,
  TokenType,
  TokenValue,
} from '../../../src/tokens/types';
import { resolvedValue } from './_resultTestUtils';

const resolveTokenValue = (
  ...args: Parameters<typeof resolveTokenValueResult>
) => resolvedValue(resolveTokenValueResult(...args));
const resolveFromContext = (
  ...args: Parameters<typeof resolveFromContextResult>
) => resolvedValue(resolveFromContextResult(...args));
const resolveCompositeTokenValue = (
  ...args: Parameters<typeof resolveCompositeTokenValueResult>
) => resolvedValue(resolveCompositeTokenValueResult(...args));

function makeContext(vars: Record<string, Token>): Map<string, Token> {
  return new Map(Object.entries(vars));
}

function dimVar(name: string, value: number): Token {
  return {
    name,
    type: 'dimension',
    value: { type: 'dimension', source: String(value) },
  };
}

function colorVar(
  name: string,
  rgba: { r: number; g: number; b: number; a: number },
): Token {
  // Serialize to hex for the source
  const hex = `#${Math.round(rgba.r * 255)
    .toString(16)
    .padStart(2, '0')}${Math.round(rgba.g * 255)
    .toString(16)
    .padStart(2, '0')}${Math.round(rgba.b * 255)
    .toString(16)
    .padStart(2, '0')}${
    rgba.a === 1
      ? ''
      : Math.round(rgba.a * 255)
          .toString(16)
          .padStart(2, '0')
  }`;
  return {
    name,
    type: 'color',
    value: { type: 'color', source: hex.endsWith('') ? hex : `${hex}ff` },
  };
}

function refVar(name: string, type: TokenType, path: string): Token {
  return { name, type, value: { type, source: `{${path}}` } as TokenValue };
}

function exprVar(name: string, expr: string): Token {
  return {
    name,
    type: 'dimension',
    value: { type: 'dimension', source: expr },
  };
}

describe('resolveTokenValue', () => {
  it('resolves dimension literal', () => {
    const token: TokenValue = { type: 'dimension', source: '16' };
    const result = resolveTokenValue(token, 'dimension', new Map());
    expect(result).toBe(16);
  });

  it('resolves color literal', () => {
    const token: TokenValue = { type: 'color', source: '#ff0000' };
    const result = resolveTokenValue(token, 'color', new Map());
    expect(result).toMatchObject({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('resolves a text literal', () => {
    const token: TokenValue = { type: 'fontFamily', source: 'Inter' };
    const result = resolveTokenValue(token, 'fontFamily', new Map());
    expect(result).toBe('Inter');
  });
});
describe('resolveFromContext', () => {
  it('resolves direct value', () => {
    const ctx = makeContext({ a: dimVar('a', 42) });
    expect(resolveFromContext('a', ctx)).toBe(42);
  });

  it('resolves reference chain', () => {
    const ctx = makeContext({
      a: refVar('a', 'dimension', 'b'),
      b: dimVar('b', 99),
    });
    expect(resolveFromContext('a', ctx)).toBe(99);
  });

  it('resolves 3-deep chain', () => {
    const ctx = makeContext({
      a: refVar('a', 'dimension', 'b'),
      b: refVar('b', 'dimension', 'c'),
      c: dimVar('c', 7),
    });
    expect(resolveFromContext('a', ctx)).toBe(7);
  });

  it('detects 2-cycle', () => {
    const ctx = makeContext({
      a: refVar('a', 'dimension', 'b'),
      b: refVar('b', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('detects 3-cycle', () => {
    const ctx = makeContext({
      a: refVar('a', 'dimension', 'b'),
      b: refVar('b', 'dimension', 'c'),
      c: refVar('c', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('returns undefined for missing path', () => {
    expect(resolveFromContext('missing', new Map())).toBeUndefined();
  });

  it('resolves expression', () => {
    const ctx = makeContext({ base: dimVar('base', 8) });
    const token: Token = {
      name: 'x',
      type: 'dimension',
      value: { type: 'dimension', source: '{base} * 2' },
    };
    const withExpr = new Map([...ctx, ['x', token]]);
    expect(resolveFromContext('x', withExpr)).toBe(16);
  });

  it('resolves expression with $path syntax', () => {
    const ctx = makeContext({ base: dimVar('base', 8) });
    const token: Token = {
      name: 'x',
      type: 'dimension',
      value: { type: 'dimension', source: '$base * 2' },
    };
    const withExpr = new Map([...ctx, ['x', token]]);
    expect(resolveFromContext('x', withExpr)).toBe(16);
  });

  it('resolves expression with cycle detection', () => {
    const ctx = makeContext({
      a: exprVar('a', '{b} + 1'),
      b: refVar('b', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('resolves color reference', () => {
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const ctx = makeContext({
      red: colorVar('red', red),
      primary: refVar('primary', 'color', 'red'),
    });
    const result = resolveFromContext('primary', ctx);
    expect(result).toMatchObject({ r: 1, g: 0, b: 0, a: 1 });
  });
});

describe('resolveCompositeTokenValue — typography', () => {
  it('resolves typography with all literal values', () => {
    const parts: TypographyParts = {
      fontFamily: 'Inter',
      fontSize: '16',
      fontWeight: '400',
      lineHeight: '24',
      letterSpacing: '0',
    };
    const token: TokenValue = { type: 'typography', parts };
    const result = resolveCompositeTokenValue(
      token,
      'typography',
      new Map(),
      new Set(),
    );
    expect(result).toEqual({
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 400,
      lineHeight: 24,
      letterSpacing: 0,
    });
  });

  it('resolves typography with references', () => {
    const ctx = makeContext({
      'font.body': {
        name: 'font.body',
        type: 'fontFamily',
        value: { type: 'fontFamily', source: 'Inter' },
      },
      'size.md': dimVar('size.md', 16),
    });
    const parts: TypographyParts = {
      fontFamily: '{font.body}',
      fontSize: '{size.md}',
      fontWeight: '400',
      lineHeight: '{size.md} * 1.5',
      letterSpacing: '0',
    };
    const token: TokenValue = { type: 'typography', parts };
    const result = resolveCompositeTokenValue(
      token,
      'typography',
      ctx,
      new Set(),
    );
    expect(result).toEqual({
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 400,
      lineHeight: 24,
      letterSpacing: 0,
    });
  });

  it('resolves typography with optional fields', () => {
    const parts: TypographyParts = {
      fontFamily: 'Inter',
      fontSize: '32',
      fontWeight: '700',
      lineHeight: '40',
      letterSpacing: '-0.5',
      textCase: 'upper',
      textDecoration: 'underline',
    };
    const token: TokenValue = { type: 'typography', parts };
    const result = resolveCompositeTokenValue(
      token,
      'typography',
      new Map(),
      new Set(),
    );
    expect(result).toMatchObject({
      textCase: 'upper',
      textDecoration: 'underline',
    });
  });
});

describe('resolveCompositeTokenValue — shadow', () => {
  it('resolves single shadow', () => {
    const part: EffectPart = {
      type: 'dropShadow',
      x: '0',
      y: '4',
      radius: '8',
      spread: '0',
      color: '#00000033',
    };
    const token: TokenValue = { type: 'effect', parts: part };
    const result = resolveCompositeTokenValue(
      token,
      'effect',
      new Map(),
      new Set(),
    );
    expect(result).toMatchObject({
      x: 0,
      y: 4,
      radius: 8,
      spread: 0,
      type: 'dropShadow',
    });
    expect((result as any).color).toMatchObject({ r: 0, g: 0, b: 0 });
  });

  it('resolves a blur effect without shadow-only fields', () => {
    const token: TokenValue = {
      type: 'effect',
      parts: { type: 'blur', radius: '4' },
    };
    expect(
      resolveCompositeTokenValue(token, 'effect', new Map(), new Set()),
    ).toEqual({ type: 'blur', radius: 4 });
  });
});

describe('resolveCompositeTokenValue — border', () => {
  it('preserves Color modifiers through a Stroke color alias', () => {
    const context = makeContext({
      ink: {
        name: 'ink',
        type: 'color',
        value: {
          type: 'color',
          source: '#ff0000ff',
          modifier: { type: 'alpha', value: '25%', space: 'srgb' },
        },
      },
      alias: refVar('alias', 'color', 'ink'),
    });
    expect(
      resolveTokenValue(
        {
          type: 'stroke',
          parts: { color: '{alias}', width: '1', style: 'solid' },
        },
        'stroke',
        context,
      ),
    ).toMatchObject({ color: { r: 1, g: 0, b: 0, a: 0.25 } });
  });

  it('resolves border', () => {
    const parts: StrokeParts = {
      color: '#000000ff',
      width: '1',
      style: 'solid',
    };
    const token: TokenValue = { type: 'stroke', parts };
    const result = resolveCompositeTokenValue(
      token,
      'stroke',
      new Map(),
      new Set(),
    );
    expect(result).toMatchObject({ width: 1, style: 'solid' });
    expect((result as any).color).toMatchObject({ r: 0, g: 0, b: 0, a: 1 });
  });
});

describe('cycle-detection is per-branch, not per-tree', () => {
  // Regression: siblings sharing a reference used to mutate a shared
  // `visited` Set, triggering a false cycle on every sibling after the
  // first. The `visited` set now snapshots per recursion so siblings
  // resolve independently.

  it('typography with two fields referencing the same token resolves both', () => {
    const ctx = makeContext({
      'size.md': dimVar('size.md', 16),
    });
    const parts: TypographyParts = {
      fontFamily: 'Inter',
      fontSize: '{size.md}',
      fontWeight: '400',
      lineHeight: '{size.md}',
      letterSpacing: '0',
    };
    const token: TokenValue = { type: 'typography', parts };
    expect(
      resolveCompositeTokenValue(token, 'typography', ctx, new Set()),
    ).toEqual({
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 400,
      lineHeight: 16,
      letterSpacing: 0,
    });
  });

  it('one effect with multiple fields sharing the same reference resolves each field', () => {
    const ctx = makeContext({ 'size.sm': dimVar('size.sm', 4) });
    const token: TokenValue = {
      type: 'effect',
      parts: {
        type: 'dropShadow',
        x: '{size.sm}',
        y: '{size.sm}',
        radius: '{size.sm}',
        spread: '0',
        color: '#ff0000',
      },
    };
    expect(
      resolveCompositeTokenValue(token, 'effect', ctx, new Set()),
    ).toMatchObject({ x: 4, y: 4, radius: 4 });
  });

  it('genuine cycle (a → b → a) is still detected', () => {
    const ctx = makeContext({
      a: refVar('a', 'dimension', 'b'),
      b: refVar('b', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('expression with multiple refs to the same token works', () => {
    const ctx = makeContext({
      base: dimVar('base', 8),
      sum: {
        name: 'sum',
        type: 'dimension',
        value: { type: 'dimension', source: '{base} + {base}' },
      },
    });
    expect(resolveFromContext('sum', ctx)).toBe(16);
  });
});
