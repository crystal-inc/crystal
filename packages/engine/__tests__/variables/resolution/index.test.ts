import { describe, it, expect } from 'vitest';
import {
  resolveVariableValue as resolveVariableValueResult,
  resolveFromContext as resolveFromContextResult,
  resolveCompositeVariableValue as resolveCompositeVariableValueResult,
} from '../../../src/variables/resolution';
import type { Variable, TypographyParts, BoxShadowPart, BorderParts, VariableType, AnyVariableValue, CompositeVariableType } from '../../../src/variables/types';
import { resolvedValue } from './_resultTestUtils';

const resolveVariableValue = (...args: Parameters<typeof resolveVariableValueResult>) =>
  resolvedValue(resolveVariableValueResult(...args));
const resolveFromContext = (...args: Parameters<typeof resolveFromContextResult>) =>
  resolvedValue(resolveFromContextResult(...args));
const resolveCompositeVariableValue = (
  ...args: Parameters<typeof resolveCompositeVariableValueResult>
) => resolvedValue(resolveCompositeVariableValueResult(...args));

function makeContext(vars: Record<string, Variable>): Map<string, Variable> {
  return new Map(Object.entries(vars));
}

function dimVar(name: string, value: number): Variable {
  return { name, type: 'dimension', value: { type: 'dimension', source: String(value) } };
}

function colorVar(name: string, rgba: { r: number; g: number; b: number; a: number }): Variable {
  // Serialize to hex for the source
  const hex = `#${Math.round(rgba.r * 255).toString(16).padStart(2, '0')}${Math.round(rgba.g * 255).toString(16).padStart(2, '0')}${Math.round(rgba.b * 255).toString(16).padStart(2, '0')}${rgba.a === 1 ? '' : Math.round(rgba.a * 255).toString(16).padStart(2, '0')}`;
  return { name, type: 'color', value: { type: 'color', source: hex.endsWith('') ? hex : `${hex}ff` } };
}

function refVar(name: string, type: VariableType, path: string): Variable {
  return { name, type, value: { type, source: `{${path}}` } as AnyVariableValue };
}

function exprVar(name: string, expr: string): Variable {
  return { name, type: 'dimension', value: { type: 'dimension', source: expr } };
}

describe('resolveVariableValue', () => {
  it('resolves dimension literal', () => {
    const token: AnyVariableValue = { type: 'dimension', source: '16' };
    const result = resolveVariableValue(token, 'dimension', new Map());
    expect(result).toBe(16);
  });

  it('resolves color literal', () => {
    const token: AnyVariableValue = { type: 'color', source: '#ff0000' };
    const result = resolveVariableValue(token, 'color', new Map());
    expect(result).toMatchObject({ r: 1, g: 0, b: 0, a: 1 });
  });

  it('resolves boolean literal', () => {
    const token: AnyVariableValue = { type: 'boolean', source: 'true' };
    const result = resolveVariableValue(token, 'boolean', new Map());
    expect(result).toBe(true);
  });

  it('resolves string literal', () => {
    const token: AnyVariableValue = { type: 'string', source: 'Inter' };
    const result = resolveVariableValue(token, 'string', new Map());
    expect(result).toBe('Inter');
  });
});
describe('resolveFromContext', () => {
  it('resolves direct value', () => {
    const ctx = makeContext({ 'a': dimVar('a', 42) });
    expect(resolveFromContext('a', ctx)).toBe(42);
  });

  it('resolves reference chain', () => {
    const ctx = makeContext({
      'a': refVar('a', 'dimension', 'b'),
      'b': dimVar('b', 99),
    });
    expect(resolveFromContext('a', ctx)).toBe(99);
  });

  it('resolves 3-deep chain', () => {
    const ctx = makeContext({
      'a': refVar('a', 'dimension', 'b'),
      'b': refVar('b', 'dimension', 'c'),
      'c': dimVar('c', 7),
    });
    expect(resolveFromContext('a', ctx)).toBe(7);
  });

  it('detects 2-cycle', () => {
    const ctx = makeContext({
      'a': refVar('a', 'dimension', 'b'),
      'b': refVar('b', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('detects 3-cycle', () => {
    const ctx = makeContext({
      'a': refVar('a', 'dimension', 'b'),
      'b': refVar('b', 'dimension', 'c'),
      'c': refVar('c', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('returns undefined for missing path', () => {
    expect(resolveFromContext('missing', new Map())).toBeUndefined();
  });

  it('resolves expression', () => {
    const ctx = makeContext({ 'base': dimVar('base', 8) });
    const variable: Variable = { name: 'x', type: 'dimension', value: { type: 'dimension', source: '{base} * 2' } };
    const withExpr = new Map([...ctx, ['x', variable]]);
    expect(resolveFromContext('x', withExpr)).toBe(16);
  });

  it('resolves expression with $path syntax', () => {
    const ctx = makeContext({ 'base': dimVar('base', 8) });
    const variable: Variable = { name: 'x', type: 'dimension', value: { type: 'dimension', source: '$base * 2' } };
    const withExpr = new Map([...ctx, ['x', variable]]);
    expect(resolveFromContext('x', withExpr)).toBe(16);
  });

  it('resolves expression with cycle detection', () => {
    const ctx = makeContext({
      'a': exprVar('a', '{b} + 1'),
      'b': refVar('b', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('resolves color reference', () => {
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const ctx = makeContext({
      'red': colorVar('red', red),
      'primary': refVar('primary', 'color', 'red'),
    });
    const result = resolveFromContext('primary', ctx);
    expect(result).toMatchObject({ r: 1, g: 0, b: 0, a: 1 });
  });
});

describe('resolveCompositeVariableValue — typography', () => {
  it('resolves typography with all literal values', () => {
    const parts: TypographyParts = {
      fontFamily: 'Inter',
      fontSize: '16',
      fontWeight: '400',
      lineHeight: '24',
      letterSpacing: '0',
    };
    const token: AnyVariableValue = { type: 'typography', parts };
    const result = resolveCompositeVariableValue(token, 'typography', new Map(), new Set());
    expect(result).toEqual({
      fontFamily: 'Inter', fontSize: 16, fontWeight: 400,
      lineHeight: 24, letterSpacing: 0,
    });
  });

  it('resolves typography with references', () => {
    const ctx = makeContext({
      'font.body': { name: 'font.body', type: 'fontFamily', value: { type: 'fontFamily', source: 'Inter' } },
      'size.md': dimVar('size.md', 16),
    });
    const parts: TypographyParts = {
      fontFamily: '{font.body}',
      fontSize: '{size.md}',
      fontWeight: '400',
      lineHeight: '{size.md} * 1.5',
      letterSpacing: '0',
    };
    const token: AnyVariableValue = { type: 'typography', parts };
    const result = resolveCompositeVariableValue(token, 'typography', ctx, new Set());
    expect(result).toEqual({
      fontFamily: 'Inter', fontSize: 16, fontWeight: 400,
      lineHeight: 24, letterSpacing: 0,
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
    const token: AnyVariableValue = { type: 'typography', parts };
    const result = resolveCompositeVariableValue(token, 'typography', new Map(), new Set());
    expect(result).toMatchObject({ textCase: 'upper', textDecoration: 'underline' });
  });
});

describe('resolveCompositeVariableValue — boxShadow', () => {
  it('resolves single shadow', () => {
    const part: BoxShadowPart = {
      type: 'dropShadow',
      x: '0',
      y: '4',
      blur: '8',
      spread: '0',
      color: '#00000033',
    };
    const token: AnyVariableValue = { type: 'boxShadow', parts: part };
    const result = resolveCompositeVariableValue(token, 'boxShadow', new Map(), new Set());
    expect(result).toMatchObject({
      x: 0, y: 4, blur: 8, spread: 0, type: 'dropShadow',
    });
    expect((result as any).color).toMatchObject({ r: 0, g: 0, b: 0 });
  });

  it('resolves shadow array', () => {
    const parts: BoxShadowPart[] = [
      { type: 'dropShadow', x: '0', y: '2', blur: '4', spread: '0', color: '#0000001a' },
      { type: 'dropShadow', x: '0', y: '4', blur: '8', spread: '0', color: '#00000033' },
    ];
    const token: AnyVariableValue = { type: 'boxShadow', parts };
    const result = resolveCompositeVariableValue(token, 'boxShadow', new Map(), new Set());
    expect(Array.isArray(result)).toBe(true);
    expect((result as unknown[]).length).toBe(2);
  });
});

describe('resolveCompositeVariableValue — border', () => {
  it('resolves border', () => {
    const parts: BorderParts = {
      color: '#000000ff',
      width: '1',
      style: 'solid',
    };
    const token: AnyVariableValue = { type: 'border', parts };
    const result = resolveCompositeVariableValue(token, 'border', new Map(), new Set());
    expect(result).toMatchObject({ width: 1, style: 'solid' });
    expect((result as any).color).toMatchObject({ r: 0, g: 0, b: 0, a: 1 });
  });
});

describe('cycle-detection is per-branch, not per-tree', () => {
  // Regression: siblings sharing a reference used to mutate a shared
  // `visited` Set, triggering a false cycle on every sibling after the
  // first. The `visited` set now snapshots per recursion so siblings
  // resolve independently.

  it('typography with two fields referencing the same variable resolves both', () => {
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
    const token: AnyVariableValue = { type: 'typography', parts };
    expect(resolveCompositeVariableValue(token, 'typography', ctx, new Set())).toEqual({
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 400,
      lineHeight: 16,
      letterSpacing: 0,
    });
  });

  it('boxShadow array with multiple shadows sharing the same color resolves all', () => {
    const ctx = makeContext({
      'brand.red': colorVar('brand.red', { r: 1, g: 0, b: 0, a: 1 }),
    });
    const parts: BoxShadowPart[] = [
      { type: 'dropShadow', x: '0', y: '2', blur: '4', spread: '0', color: '{brand.red}' },
      { type: 'dropShadow', x: '0', y: '8', blur: '16', spread: '0', color: '{brand.red}' },
    ];
    const token: AnyVariableValue = { type: 'boxShadow', parts };
    const result = resolveCompositeVariableValue(token, 'boxShadow', ctx, new Set()) as Array<{ color: { r: number } }>;
    expect(result).toHaveLength(2);
    expect(result[0]!.color.r).toBeCloseTo(1, 2);
    expect(result[1]!.color.r).toBeCloseTo(1, 2);
  });

  it('genuine cycle (a → b → a) is still detected', () => {
    const ctx = makeContext({
      'a': refVar('a', 'dimension', 'b'),
      'b': refVar('b', 'dimension', 'a'),
    });
    expect(resolveFromContext('a', ctx)).toBeUndefined();
  });

  it('expression with multiple refs to the same variable works', () => {
    const ctx = makeContext({
      'base': dimVar('base', 8),
      'sum': { name: 'sum', type: 'dimension', value: { type: 'dimension', source: '{base} + {base}' } },
    });
    expect(resolveFromContext('sum', ctx)).toBe(16);
  });
});
