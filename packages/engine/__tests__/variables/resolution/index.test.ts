import { describe, it, expect } from 'vitest';
import { resolveValue, resolveFromContext, resolveComposite } from '../../../src/variables/resolution';
import type { Variable, TypographyValue, BoxShadowValue, BorderValue, VariableType } from '../../../src/variables/types';

function makeContext(vars: Record<string, Variable>): Map<string, Variable> {
  return new Map(Object.entries(vars));
}

function dimVar(name: string, value: number): Variable {
  return { name, type: 'dimension', value: { kind: 'raw', value } };
}

function colorVar(name: string, rgba: { r: number; g: number; b: number; a: number }): Variable {
  return { name, type: 'color', value: { kind: 'raw', value: rgba } };
}

function refVar(name: string, type: VariableType, path: string): Variable {
  // Cast through unknown: TypedValue<T> is a conditional type parameterised
  // by the string literal, but this helper uses the widened `VariableType`.
  const value = { kind: 'reference' as const, path, expectedType: type } as unknown as Variable['value'];
  return { name, type, value };
}

function exprVar(name: string, expr: string): Variable {
  return { name, type: 'dimension', value: { kind: 'expression', expr, expectedType: 'dimension' } };
}

describe('resolveValue', () => {
  it('resolves raw atomic value', () => {
    const result = resolveValue({ kind: 'raw', value: 16 }, new Map());
    expect(result).toBe(16);
  });

  it('resolves raw color', () => {
    const rgba = { r: 1, g: 0, b: 0, a: 1 };
    expect(resolveValue({ kind: 'raw', value: rgba }, new Map())).toEqual(rgba);
  });

  it('resolves raw boolean', () => {
    expect(resolveValue({ kind: 'raw', value: true }, new Map())).toBe(true);
  });

  it('resolves raw string', () => {
    expect(resolveValue({ kind: 'raw', value: 'Inter' }, new Map())).toBe('Inter');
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
    const variable: Variable = { name: 'x', type: 'dimension', value: { kind: 'expression', expr: '{base} * 2', expectedType: 'dimension' } };
    const withExpr = makeContext({ ...Object.fromEntries(ctx), 'x': variable });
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
    expect(resolveFromContext('primary', ctx)).toEqual(red);
  });
});

describe('resolveComposite — typography', () => {
  it('resolves typography with all raw values', () => {
    const typo: TypographyValue = {
      fontFamily: { kind: 'raw', value: 'Inter' },
      fontSize: { kind: 'raw', value: 16 },
      fontWeight: { kind: 'raw', value: 400 },
      lineHeight: { kind: 'raw', value: 24 },
      letterSpacing: { kind: 'raw', value: 0 },
    };
    const result = resolveComposite('typography', typo, new Map());
    expect(result).toEqual({
      fontFamily: 'Inter', fontSize: 16, fontWeight: 400,
      lineHeight: 24, letterSpacing: 0,
    });
  });

  it('resolves typography with references', () => {
    const ctx = makeContext({
      'font.body': { name: 'font.body', type: 'fontFamily', value: { kind: 'raw', value: 'Inter' } },
      'size.md': dimVar('size.md', 16),
    });
    const typo: TypographyValue = {
      fontFamily: { kind: 'reference', path: 'font.body', expectedType: 'fontFamily' },
      fontSize: { kind: 'reference', path: 'size.md', expectedType: 'dimension' },
      fontWeight: { kind: 'raw', value: 400 },
      lineHeight: { kind: 'expression', expr: '{size.md} * 1.5', expectedType: 'dimension' },
      letterSpacing: { kind: 'raw', value: 0 },
    };
    const result = resolveComposite('typography', typo, ctx);
    expect(result).toEqual({
      fontFamily: 'Inter', fontSize: 16, fontWeight: 400,
      lineHeight: 24, letterSpacing: 0,
    });
  });

  it('resolves typography with optional fields', () => {
    const typo: TypographyValue = {
      fontFamily: { kind: 'raw', value: 'Inter' },
      fontSize: { kind: 'raw', value: 32 },
      fontWeight: { kind: 'raw', value: 700 },
      lineHeight: { kind: 'raw', value: 40 },
      letterSpacing: { kind: 'raw', value: -0.5 },
      textCase: { kind: 'raw', value: 'uppercase' },
      textDecoration: { kind: 'raw', value: 'underline' },
    };
    const result = resolveComposite('typography', typo, new Map());
    expect(result).toMatchObject({ textCase: 'uppercase', textDecoration: 'underline' });
  });
});

describe('resolveComposite — boxShadow', () => {
  it('resolves single shadow', () => {
    const shadow: BoxShadowValue = {
      x: { kind: 'raw', value: 0 },
      y: { kind: 'raw', value: 4 },
      blur: { kind: 'raw', value: 8 },
      spread: { kind: 'raw', value: 0 },
      color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 0.2 } },
      type: 'dropShadow',
    };
    const result = resolveComposite('boxShadow', shadow, new Map());
    expect(result).toEqual({
      x: 0, y: 4, blur: 8, spread: 0,
      color: { r: 0, g: 0, b: 0, a: 0.2 }, type: 'dropShadow',
    });
  });

  it('resolves shadow array', () => {
    const shadows: BoxShadowValue[] = [
      { x: { kind: 'raw', value: 0 }, y: { kind: 'raw', value: 2 }, blur: { kind: 'raw', value: 4 }, spread: { kind: 'raw', value: 0 }, color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 0.1 } }, type: 'dropShadow' },
      { x: { kind: 'raw', value: 0 }, y: { kind: 'raw', value: 4 }, blur: { kind: 'raw', value: 8 }, spread: { kind: 'raw', value: 0 }, color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 0.2 } }, type: 'dropShadow' },
    ];
    const result = resolveComposite('boxShadow', shadows, new Map());
    expect(Array.isArray(result)).toBe(true);
    expect((result as unknown[]).length).toBe(2);
  });
});

describe('resolveComposite — border', () => {
  it('resolves border', () => {
    const border: BorderValue = {
      color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } },
      width: { kind: 'raw', value: 1 },
      style: 'solid',
    };
    const result = resolveComposite('border', border, new Map());
    expect(result).toEqual({ color: { r: 0, g: 0, b: 0, a: 1 }, width: 1, style: 'solid' });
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
    const typo: TypographyValue = {
      fontFamily: { kind: 'raw', value: 'Inter' },
      fontSize: { kind: 'reference', path: 'size.md', expectedType: 'dimension' },
      fontWeight: { kind: 'raw', value: 400 },
      lineHeight: { kind: 'reference', path: 'size.md', expectedType: 'dimension' },
      letterSpacing: { kind: 'raw', value: 0 },
    };
    expect(resolveComposite('typography', typo, ctx)).toEqual({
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
    const dim = (v: number) => ({ kind: 'raw' as const, value: v });
    const result = resolveComposite(
      'boxShadow',
      [
        {
          x: dim(0), y: dim(2), blur: dim(4), spread: dim(0),
          color: { kind: 'reference', path: 'brand.red', expectedType: 'color' },
          type: 'dropShadow',
        },
        {
          x: dim(0), y: dim(8), blur: dim(16), spread: dim(0),
          color: { kind: 'reference', path: 'brand.red', expectedType: 'color' },
          type: 'dropShadow',
        },
      ] satisfies BoxShadowValue[],
      ctx,
    ) as Array<{ color: { r: number } }>;
    expect(result).toHaveLength(2);
    expect(result[0]!.color.r).toBe(1);
    expect(result[1]!.color.r).toBe(1);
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
      'sum': { name: 'sum', type: 'dimension', value: { kind: 'expression', expr: '{base} + {base}', expectedType: 'dimension' } },
    });
    expect(resolveFromContext('sum', ctx)).toBe(16);
  });
});
