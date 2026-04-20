import { describe, it, expect } from 'vitest';
import { evaluateExpression } from '../../src/variables/resolution/expression';

describe('evaluateExpression', () => {
  const noRefs = () => undefined;

  // Basic arithmetic
  it('evaluates simple number', () => expect(evaluateExpression('42', noRefs)).toBe(42));
  it('evaluates decimal', () => expect(evaluateExpression('1.5', noRefs)).toBe(1.5));
  it('addition', () => expect(evaluateExpression('10 + 5', noRefs)).toBe(15));
  it('subtraction', () => expect(evaluateExpression('10 - 3', noRefs)).toBe(7));
  it('multiplication', () => expect(evaluateExpression('4 * 3', noRefs)).toBe(12));
  it('division', () => expect(evaluateExpression('10 / 4', noRefs)).toBe(2.5));
  it('operator precedence', () => expect(evaluateExpression('2 + 3 * 4', noRefs)).toBe(14));
  it('parentheses', () => expect(evaluateExpression('(2 + 3) * 4', noRefs)).toBe(20));
  it('unary minus', () => expect(evaluateExpression('-5 + 3', noRefs)).toBe(-2));
  it('nested parens', () => expect(evaluateExpression('((2 + 3) * (4 - 1))', noRefs)).toBe(15));

  // Functions
  it('round()', () => expect(evaluateExpression('round(1.6)', noRefs)).toBe(2));
  it('ceil()', () => expect(evaluateExpression('ceil(1.1)', noRefs)).toBe(2));
  it('floor()', () => expect(evaluateExpression('floor(1.9)', noRefs)).toBe(1));
  it('round with expression', () => expect(evaluateExpression('round(7 / 3)', noRefs)).toBe(2));

  // References
  it('single reference', () => {
    expect(evaluateExpression('{spacing.base}', (p) => p === 'spacing.base' ? 8 : undefined)).toBe(8);
  });
  it('reference with math', () => {
    expect(evaluateExpression('{spacing.base} * 2', (p) => p === 'spacing.base' ? 8 : undefined)).toBe(16);
  });
  it('multiple references', () => {
    const resolve = (p: string) => ({ 'a': 10, 'b': 3 } as Record<string, number>)[p];
    expect(evaluateExpression('{a} + {b}', resolve)).toBe(13);
  });
  it('complex expression', () => {
    expect(evaluateExpression('round(({base} + 2) * 1.5)', (p) => p === 'base' ? 8 : undefined)).toBe(15);
  });
  it('reference in function', () => {
    expect(evaluateExpression('floor({x} / {y})', (p) => ({ 'x': 10, 'y': 3 } as Record<string, number>)[p])).toBe(3);
  });

  // Error cases
  it('unresolved reference → undefined', () => {
    expect(evaluateExpression('{unknown}', noRefs)).toBeUndefined();
  });
  it('division by zero → undefined', () => {
    expect(evaluateExpression('10 / 0', noRefs)).toBeUndefined();
  });
  it('malformed expression → undefined', () => {
    expect(evaluateExpression('10 +', noRefs)).toBeUndefined();
  });
  it('empty string → undefined', () => {
    expect(evaluateExpression('', noRefs)).toBeUndefined();
  });
  it('unclosed brace → undefined', () => {
    expect(evaluateExpression('{spacing.base', noRefs)).toBeUndefined();
  });
});
