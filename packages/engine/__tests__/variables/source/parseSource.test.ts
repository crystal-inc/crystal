import { describe, it, expect } from 'vitest';
import { parseSource } from '../../../src/variables/source/parseSource';

describe('parseSource — dispatch', () => {
  it('detects pure reference syntax', () => {
    expect(parseSource('{space.base}', 'dimension')).toEqual({
      kind: 'reference', path: 'space.base',
    });
  });

  it('detects expression with operator', () => {
    const r = parseSource('{a} * 2', 'dimension');
    expect(r.kind).toBe('expression');
  });

  it('detects literal (no braces)', () => {
    const r = parseSource('16px', 'dimension');
    expect(r.kind).toBe('literal');
  });

  it('returns invalid for malformed reference', () => {
    expect(parseSource('{unclosed', 'dimension').kind).toBe('invalid');
  });
});

describe('reference-free arithmetic', () => {
  it('classifies bare math as an expression', () => {
    expect(parseSource('25 + 3', 'number')).toEqual({ kind: 'expression', expr: '25 + 3' });
    expect(parseSource('100 / 2', 'sizing')).toEqual({ kind: 'expression', expr: '100 / 2' });
    expect(parseSource('2 * (3 + 4)', 'number')).toEqual({ kind: 'expression', expr: '2 * (3 + 4)' });
  });
  it('still prefers a literal when the whole string parses as one', () => {
    expect(parseSource('50%', 'sizing')).toMatchObject({ kind: 'literal' });
    expect(parseSource('16px', 'sizing')).toMatchObject({ kind: 'literal' });
    expect(parseSource('-5', 'number')).toMatchObject({ kind: 'literal' });
    expect(parseSource('1.5rem', 'fontSize')).toMatchObject({ kind: 'literal' });
    expect(parseSource('.5', 'number')).toMatchObject({ kind: 'literal' });
    expect(parseSource('-.25rem', 'fontSize')).toMatchObject({ kind: 'literal' });
  });
  it('keeps the stray-brace guard ahead of the arithmetic fallback', () => {
    expect(parseSource('{spacing', 'sizing')).toMatchObject({ kind: 'invalid' });
  });
  it('leaves reference-bearing expressions unchanged', () => {
    expect(parseSource('{spacing.base} * 2', 'sizing')).toEqual({ kind: 'expression', expr: '{spacing.base} * 2' });
  });
  it('rejects unit-bearing arithmetic instead of mis-evaluating it', () => {
    // `100% - 10`: `%` is the modulo operator to expr-eval, so the old arithmetic
    // fallback silently evaluated `100 % 10 = 0` (width → 0). A unit token glued
    // to a digit can't be valid reference-free arithmetic, so reject it cleanly.
    expect(parseSource('100% - 10', 'sizing')).toMatchObject({ kind: 'invalid' });
    expect(parseSource('100%-10', 'sizing')).toMatchObject({ kind: 'invalid' });
    expect(parseSource('5px + 2', 'sizing')).toMatchObject({ kind: 'invalid' });
  });
  it('keeps unitless modulo working as an expression', () => {
    expect(parseSource('10 % 3', 'number')).toEqual({ kind: 'expression', expr: '10 % 3' });
  });
});
