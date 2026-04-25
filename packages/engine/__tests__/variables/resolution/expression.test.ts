import { describe, expect, it } from 'vitest';
import { evaluateExpression } from '../../../src/variables/resolution/expression';

const always = (path: string): number | undefined => {
  if (path === 'a') return 10;
  if (path === 'b') return 3;
  if (path === 'colors.factor') return 2;
  return undefined;
};

describe('evaluateExpression — operators', () => {
  it('evaluates simple number', () => expect(evaluateExpression('42', always)).toBe(42));
  it('evaluates decimal', () => expect(evaluateExpression('1.5', always)).toBe(1.5));
  it('adds', () => expect(evaluateExpression('2 + 3', always)).toBe(5));
  it('subtracts', () => expect(evaluateExpression('10 - 4', always)).toBe(6));
  it('multiplies', () => expect(evaluateExpression('4 * 5', always)).toBe(20));
  it('divides', () => expect(evaluateExpression('12 / 4', always)).toBe(3));
  it('decimal division', () => expect(evaluateExpression('10 / 4', always)).toBe(2.5));
  it('modulo', () => expect(evaluateExpression('10 % 3', always)).toBe(1));
  it('exponent', () => expect(evaluateExpression('2 ^ 3', always)).toBe(8));
  it('unary minus', () => expect(evaluateExpression('-5 + 10', always)).toBe(5));
  it('parens', () => expect(evaluateExpression('(2 + 3) * 4', always)).toBe(20));
  it('operator precedence', () => expect(evaluateExpression('2 + 3 * 4', always)).toBe(14));
  it('nested parens', () => expect(evaluateExpression('((2 + 3) * (4 - 1))', always)).toBe(15));
});

describe('evaluateExpression — whitelisted functions', () => {
  it('roundTo(value, decimals)', () => expect(evaluateExpression('roundTo(3.14159, 2)', always)).toBe(3.14));
  it('round', () => expect(evaluateExpression('round(3.6)', always)).toBe(4));
  it('floor', () => expect(evaluateExpression('floor(3.9)', always)).toBe(3));
  it('ceil', () => expect(evaluateExpression('ceil(3.1)', always)).toBe(4));
  it('abs', () => expect(evaluateExpression('abs(-5)', always)).toBe(5));
  it('min', () => expect(evaluateExpression('min(5, 2, 8)', always)).toBe(2));
  it('max', () => expect(evaluateExpression('max(5, 2, 8)', always)).toBe(8));
  it('pow', () => expect(evaluateExpression('pow(2, 5)', always)).toBe(32));
  it('clamped', () => expect(evaluateExpression('clamped(15, 0, 10)', always)).toBe(10));
  it('lerp', () => expect(evaluateExpression('lerp(0.5, 0, 100)', always)).toBe(50));
  it('norm', () => expect(evaluateExpression('norm(5, 0, 10)', always)).toBe(0.5));
});

describe('evaluateExpression — references', () => {
  it('resolves {path} syntax', () => expect(evaluateExpression('{a} + {b}', always)).toBe(13));
  it('resolves $path syntax', () => expect(evaluateExpression('$a + $b', always)).toBe(13));
  it('resolves dotted {path}', () => expect(evaluateExpression('{colors.factor} * 5', always)).toBe(10));
  it('resolves dotted $path', () => expect(evaluateExpression('$colors.factor * 5', always)).toBe(10));
  it('returns undefined for unknown reference', () => expect(evaluateExpression('{missing} + 1', always)).toBeUndefined());
  it('reference inside function', () => expect(evaluateExpression('floor({a} / {b})', always)).toBe(3));
  it('complex expression with refs and functions', () =>
    expect(evaluateExpression('round(({a} + 2) * 1.5)', always)).toBe(18));
});

describe('evaluateExpression — error paths', () => {
  it('returns undefined for syntax error', () => expect(evaluateExpression('2 +', always)).toBeUndefined());
  it('returns undefined for unknown function', () => expect(evaluateExpression('sqrt(4)', always)).toBeUndefined());
  it('returns undefined for empty input', () => expect(evaluateExpression('', always)).toBeUndefined());
  it('returns undefined for division by zero', () => expect(evaluateExpression('1 / 0', always)).toBeUndefined());
  it('returns undefined for unclosed brace', () => expect(evaluateExpression('{spacing.base', always)).toBeUndefined());
});
