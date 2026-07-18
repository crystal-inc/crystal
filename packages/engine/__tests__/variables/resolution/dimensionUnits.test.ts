/**
 * Dimension-family resolution: every type × every unit case must produce
 * the same px number. Coverage matrix sourced from `_dimensionCases.ts`
 * — keep new cases there so every layer (primitive, composite, write-back,
 * UI integration) tests the same matrix.
 */
import { describe, expect, it } from 'vitest';
import { resolveVariableValue as resolveVariableValueResult } from '../../../src/variables/resolution';
import { validateVariableValue } from '../../../src/variables/validation';
import { parseSource } from '../../../src/variables/source/parseSource';
import { parseLiteral } from '../../../src/variables/source/literalParsers';
import type { AnyVariableValue, Variable } from '../../../src/variables/types';
import { DIMENSION_CASES, DIMENSION_FAMILY } from '../_dimensionCases';
import { resolvedValue } from './_resultTestUtils';

const resolveVariableValue = (...args: Parameters<typeof resolveVariableValueResult>) =>
  resolvedValue(resolveVariableValueResult(...args));

describe('dimension-family resolution → px number', () => {
  for (const type of DIMENSION_FAMILY) {
    describe(type, () => {
      for (const { source, expectedPx } of DIMENSION_CASES) {
        it(`"${source}" resolves to ${expectedPx}`, () => {
          const value = { type, source } as AnyVariableValue;
          expect(resolveVariableValue(value, type, new Map())).toBe(expectedPx);
        });
      }
    });
  }
});
describe('dimension-family parse + validation round-trip', () => {
  for (const { source } of DIMENSION_CASES) {
    it(`"${source}" parses as a dimension literal`, () => {
      expect(parseLiteral(source, 'sizing')?.type).toBe('dimension');
    });

    it(`parseSource("${source}", 'sizing') is a literal`, () => {
      expect(parseSource(source, 'sizing')).toMatchObject({ kind: 'literal' });
    });

    it(`validateVariableValue('sizing', { source: "${source}" }) ok`, () => {
      expect(validateVariableValue('sizing', { type: 'sizing', source }).ok).toBe(true);
    });
  }
});

describe('dimension reference resolution (unit must propagate)', () => {
  for (const { source, expectedPx } of DIMENSION_CASES) {
    it(`reference to a sizing variable "${source}" resolves to ${expectedPx}`, () => {
      const ctx = new Map<string, Variable>([
        ['size', { name: 'size', type: 'sizing', value: { type: 'sizing', source } }],
      ]);
      expect(resolveVariableValue({ type: 'sizing', source: '{size}' }, 'sizing', ctx)).toBe(expectedPx);
      expect(resolveVariableValue({ type: 'sizing', source: '$size' }, 'sizing', ctx)).toBe(expectedPx);
    });
  }

  it('expression on a "1rem" reference produces a px number', () => {
    const ctx = new Map<string, Variable>([
      ['base', { name: 'base', type: 'sizing', value: { type: 'sizing', source: '1rem' } }],
    ]);
    expect(resolveVariableValue({ type: 'sizing', source: '{base} * 2' }, 'sizing', ctx)).toBe(32);
  });
});
