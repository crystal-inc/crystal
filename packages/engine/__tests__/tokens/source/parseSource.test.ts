import { describe, it, expect } from 'vitest';
import { parseSource } from '../../../src/tokens/source/parseSource';

describe('parseSource — dispatch', () => {
  it('detects pure reference syntax', () => {
    expect(parseSource('{space.base}', 'dimension')).toEqual({
      kind: 'reference',
      path: 'space.base',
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
    expect(parseSource('25 + 3', 'number')).toEqual({
      kind: 'expression',
      expr: '25 + 3',
    });
    expect(parseSource('100 / 2', 'sizing')).toEqual({
      kind: 'expression',
      expr: '100 / 2',
    });
    expect(parseSource('2 * (3 + 4)', 'number')).toEqual({
      kind: 'expression',
      expr: '2 * (3 + 4)',
    });
  });
  it('still prefers a literal when the whole string parses as one', () => {
    expect(parseSource('50%', 'sizing')).toMatchObject({ kind: 'literal' });
    expect(parseSource('16px', 'sizing')).toMatchObject({ kind: 'literal' });
    expect(parseSource('-5', 'number')).toMatchObject({ kind: 'literal' });
    expect(parseSource('1.5rem', 'fontSize')).toMatchObject({
      kind: 'literal',
    });
    expect(parseSource('.5', 'number')).toMatchObject({ kind: 'literal' });
    expect(parseSource('-.25rem', 'fontSize')).toMatchObject({
      kind: 'literal',
    });
  });
  it('keeps the stray-brace guard ahead of the arithmetic fallback', () => {
    expect(parseSource('{spacing', 'sizing')).toMatchObject({
      kind: 'invalid',
    });
  });
  it('leaves reference-bearing expressions unchanged', () => {
    expect(parseSource('{spacing.base} * 2', 'sizing')).toEqual({
      kind: 'expression',
      expr: '{spacing.base} * 2',
    });
  });
  it('classifies unit-bearing arithmetic as an expression', () => {
    // These were REJECTED while the evaluator could not read units: `%` is
    // modulo to expr-eval, so `100% - 10` silently evaluated as `100 % 10 = 0`
    // and a width collapsed. Refusing them kept the wrong answer off screen at
    // the cost of the right one.
    //
    // `normalizeExpressionUnits` now rewrites each glued unit as its px value
    // before the evaluator runs, so the ambiguity is gone at the source and
    // these classify normally. The VALUES they produce are pinned in the
    // value-parsing catalogue, which is where the old `= 0` bug would resurface.
    expect(parseSource('100% - 10', 'sizing')).toMatchObject({
      kind: 'expression',
    });
    expect(parseSource('100%-10', 'sizing')).toMatchObject({
      kind: 'expression',
    });
    expect(parseSource('5px + 2', 'sizing')).toMatchObject({
      kind: 'expression',
    });
  });
  it('keeps unitless modulo working as an expression', () => {
    expect(parseSource('10 % 3', 'number')).toEqual({
      kind: 'expression',
      expr: '10 % 3',
    });
  });
});
