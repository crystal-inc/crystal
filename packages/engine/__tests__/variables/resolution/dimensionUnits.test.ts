/**
 * Variables of dimension-family types persist their source string verbatim
 * (Tokens-Studio convention) and resolve to a px number.
 *
 * Coverage matrix per unit, across the full dimension-family type set —
 * sizing, spacing, borderRadius, borderWidth, fontSize, lineHeight,
 * letterSpacing, paragraphSpacing, paragraphIndent, dimension.
 *
 *   "10"     → 10  (unitless: keep as-is)
 *   "10px"   → 10  (already px)
 *   "1rem"   → 16  (× 16 default base)
 *   "1em"    → 16  (× 16 default base)
 *   "50%"    → 0.5 (÷ 100)
 *   "-5px"   → -5  (negative)
 *   "1.5rem" → 24  (fractional)
 */
import { describe, expect, it } from 'vitest';
import { resolveVariableValue } from '../../../src/variables/resolution';
import { validateVariableValue } from '../../../src/variables/validation';
import { parseSource } from '../../../src/variables/source/parseSource';
import { parseLiteral } from '../../../src/variables/source/literalParsers';
import type { AnyVariableValue, Variable, VariableType } from '../../../src/variables/types';

const DIMENSION_FAMILY: VariableType[] = [
  'dimension', 'sizing', 'spacing',
  'borderRadius', 'borderWidth',
  'fontSize', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'paragraphIndent',
];

const CASES: Array<[source: string, expected: number]> = [
  ['10', 10],
  ['10px', 10],
  ['1rem', 16],
  ['1em', 16],
  ['1.5rem', 24],
  ['50%', 0.5],
  ['-5px', -5],
  ['0', 0],
];

describe('dimension-family resolution → px number', () => {
  for (const type of DIMENSION_FAMILY) {
    describe(type, () => {
      for (const [source, expected] of CASES) {
        it(`"${source}" resolves to ${expected}`, () => {
          const value = { type, source } as AnyVariableValue;
          expect(resolveVariableValue(value, type, new Map())).toBe(expected);
        });
      }
    });
  }
});

describe('dimension-family parse + validation round-trip', () => {
  for (const [source] of CASES) {
    it(`"${source}" parses as a dimension literal`, () => {
      const lit = parseLiteral(source, 'sizing');
      expect(lit?.type).toBe('dimension');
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
  it('reference to a "1rem" sizing variable resolves to 16', () => {
    const ctx = new Map<string, Variable>([
      ['size.base', { name: 'size.base', type: 'sizing', value: { type: 'sizing', source: '1rem' } }],
    ]);
    expect(resolveVariableValue({ type: 'sizing', source: '{size.base}' }, 'sizing', ctx)).toBe(16);
    expect(resolveVariableValue({ type: 'sizing', source: '$size.base' }, 'sizing', ctx)).toBe(16);
  });

  it('expression on a "1rem" reference produces a px number', () => {
    const ctx = new Map<string, Variable>([
      ['base', { name: 'base', type: 'sizing', value: { type: 'sizing', source: '1rem' } }],
    ]);
    // {base} resolves to 16, then × 2 = 32
    expect(resolveVariableValue({ type: 'sizing', source: '{base} * 2' }, 'sizing', ctx)).toBe(32);
  });
});
