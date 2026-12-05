/**
 * Boundary probes for `parseUnitValue` — the grammar gate every dimension
 * source string passes through. Derived from the regex contract + the
 * Number.isFinite guards, independent of the current output.
 */
import { describe, expect, it } from 'vitest';
import { parseUnitValue } from '../../../src/tokens/resolution/units';

describe('parseUnitValue — numeric-input guards', () => {
  it('rejects non-finite numbers (NaN, ±Infinity)', () => {
    expect(parseUnitValue(NaN)).toBeUndefined();
    expect(parseUnitValue(Infinity)).toBeUndefined();
    expect(parseUnitValue(-Infinity)).toBeUndefined();
  });

  it('accepts finite numbers incl. 0 and negatives as unit=null', () => {
    expect(parseUnitValue(0)).toEqual({ value: 0, unit: null });
    expect(parseUnitValue(-3.5)).toEqual({ value: -3.5, unit: null });
  });
});

describe('parseUnitValue — string grammar boundaries', () => {
  it('accepts leading-dot decimals with a unit', () => {
    expect(parseUnitValue('.5rem')).toEqual({ value: 0.5, unit: 'rem' });
    expect(parseUnitValue('-.25rem')).toEqual({ value: -0.25, unit: 'rem' });
  });

  it('preserves raw units and trims the source', () => {
    expect(parseUnitValue('  16px  ')).toEqual({ value: 16, unit: 'px' });
    expect(parseUnitValue('50%')).toEqual({ value: 50, unit: '%' });
    expect(parseUnitValue('42')).toEqual({ value: 42, unit: null });
  });

  it('rejects a trailing bare dot (no fractional digits)', () => {
    expect(parseUnitValue('5.')).toBeUndefined();
    expect(parseUnitValue('5.px')).toBeUndefined();
  });

  it('rejects scientific notation (e-notation is not a supported unit grammar)', () => {
    expect(parseUnitValue('1e3')).toBeUndefined();
  });

  it('rejects an unknown unit suffix', () => {
    expect(parseUnitValue('16pt')).toBeUndefined();
    expect(parseUnitValue('16 px')).toBeUndefined(); // internal space
  });

  it('rejects missing numbers, bare signs and bare units', () => {
    expect(parseUnitValue('')).toBeUndefined();
    expect(parseUnitValue('-')).toBeUndefined();
    expect(parseUnitValue('px')).toBeUndefined();
    expect(parseUnitValue('%')).toBeUndefined();
  });
});
