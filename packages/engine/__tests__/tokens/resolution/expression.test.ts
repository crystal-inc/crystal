import { describe, expect, it } from 'vitest';
import { evaluateExpression } from '../../../src/tokens/resolution/expression';

const always = (path: string): number | undefined => {
  if (path === 'a') return 10;
  if (path === 'b') return 3;
  if (path === 'colors.factor') return 2;
  return undefined;
};

it('evaluates decimal arithmetic, operator precedence and grouping', () => {
  for (const [expression, expected] of [
    ['1.5', 1.5],
    ['10 / 4', 2.5],
    ['10 % 3', 1],
    ['2 ^ 3', 8],
    ['-5 + 10', 5],
    ['2 + 3 * 4', 14],
    ['((2 + 3) * (4 - 1))', 15],
  ] as const) {
    expect
      .soft(evaluateExpression(expression, always), expression)
      .toBe(expected);
  }
});

it('evaluates every supported math function', () => {
  for (const [expression, expected] of [
    ['roundTo(3.14159, 2)', 3.14],
    ['round(3.6)', 4],
    ['floor(3.9)', 3],
    ['ceil(3.1)', 4],
    ['abs(-5)', 5],
    ['min(5, 2, 8)', 2],
    ['max(5, 2, 8)', 8],
    ['pow(2, 5)', 32],
    ['clamped(15, 0, 10)', 10],
    ['lerp(0.5, 0, 100)', 50],
    ['norm(5, 0, 10)', 0.5],
  ] as const) {
    expect
      .soft(evaluateExpression(expression, always), expression)
      .toBe(expected);
  }
});

describe('evaluateExpression — references', () => {
  it('resolves dotted and plain paths in both reference spellings', () => {
    expect(
      evaluateExpression(
        '$a + { b } * ($colors.factor + {colors.factor})',
        always,
      ),
    ).toBe(22);
  });
  it('returns undefined for unknown reference', () =>
    expect(evaluateExpression('{missing} + 1', always)).toBeUndefined());
  it('evaluates a reference inside a nested function argument', () => {
    expect(evaluateExpression('floor(({a} + 1) / {b})', always)).toBe(3);
  });
});

it('returns undefined for syntax, lookup and arithmetic errors', () => {
  for (const expression of ['2 +', 'sqrt(4)', '', '1 / 0', '{spacing.base']) {
    expect
      .soft(evaluateExpression(expression, always), JSON.stringify(expression))
      .toBeUndefined();
  }
});
