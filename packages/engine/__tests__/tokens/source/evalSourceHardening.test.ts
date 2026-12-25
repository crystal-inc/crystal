/**
 * Security: token source expressions go through `evalSource`, which must
 * reject any built-in function not on the whitelist (no `sqrt`, no `random`,
 * no `if`, etc.). Without hardening a malicious or accidental token like
 * `"sqrt(16)"` would silently evaluate; we want it to fail as "unknown function"
 * the same way `expression.ts:evaluateExpression` already does.
 */
import { describe, it, expect } from 'vitest';
import { resolveTokenValue as resolveTokenValueResult } from '../../../src/tokens/resolution';
import { hardenedParser } from '../../../src/tokens/source/hardenedParser';
import { resolvedValue } from '../resolution/_resultTestUtils';

const resolveTokenValue = (
  ...args: Parameters<typeof resolveTokenValueResult>
) => resolvedValue(resolveTokenValueResult(...args));

describe('evalSource: expression evaluator hardening', () => {
  const ctx = new Map([
    [
      'a',
      { name: 'a', type: 'number', value: { type: 'number', source: '1' } },
    ],
  ]) as never;

  it('whitelisted arithmetic + reference evaluates normally', () => {
    expect(
      resolveTokenValue({ type: 'number', source: '{a} + 4' }, 'number', ctx),
    ).toBe(5);
    expect(
      resolveTokenValue({ type: 'number', source: '{a} * 10' }, 'number', ctx),
    ).toBe(10);
  });

  it.each([
    ['sqrt(4)'],
    ['sin(0)'],
    ['cos(0)'],
    ['log(10)'],
    ['random()'],
    ['atan2(1, 1)'],
    ['exp(1)'],
  ])('disallowed built-in %j returns undefined', (expr) => {
    expect(
      resolveTokenValue(
        { type: 'number', source: `${expr} + {a}` },
        'number',
        ctx,
      ),
    ).toBeUndefined();
  });

  // The parser refuses to reach a prototype: `constructor` would otherwise
  // hand the expression the Object function, and `__proto__` Object.prototype.
  it.each([['constructor'], ['__proto__'], ['x.__proto__']])(
    'prototype access %j throws',
    (source) => {
      expect(() => hardenedParser.parse(source).evaluate({ x: 1 })).toThrow(
        /prototype access/,
      );
    },
  );
});
