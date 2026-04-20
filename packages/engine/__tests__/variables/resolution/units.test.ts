import { describe, expect, it } from 'vitest';
import {
  parseUnitValue,
  serializeUnitValue,
  addUnits,
  subUnits,
  mulUnits,
  divUnits,
  type UnitValue,
} from '../../../src/variables/resolution/units';

describe('parseUnitValue', () => {
  it('parses "16px"', () => {
    expect(parseUnitValue('16px')).toEqual({ value: 16, unit: 'px' });
  });

  it('parses "1.5rem"', () => {
    expect(parseUnitValue('1.5rem')).toEqual({ value: 1.5, unit: 'rem' });
  });

  it('parses "50%"', () => {
    expect(parseUnitValue('50%')).toEqual({ value: 50, unit: '%' });
  });

  it('parses plain numbers as unit=null', () => {
    expect(parseUnitValue('42')).toEqual({ value: 42, unit: null });
  });

  it('parses numeric input as unit=null', () => {
    expect(parseUnitValue(42)).toEqual({ value: 42, unit: null });
  });

  it('returns undefined for invalid input', () => {
    expect(parseUnitValue('abc')).toBeUndefined();
    expect(parseUnitValue('')).toBeUndefined();
  });

  it('parses negative numbers', () => {
    expect(parseUnitValue('-5px')).toEqual({ value: -5, unit: 'px' });
  });
});

describe('serializeUnitValue', () => {
  it('formats px', () => {
    expect(serializeUnitValue({ value: 16, unit: 'px' })).toBe('16px');
  });

  it('formats unitless as bare number string', () => {
    expect(serializeUnitValue({ value: 42, unit: null })).toBe('42');
  });

  it('round-trips through parseUnitValue', () => {
    const inputs: UnitValue[] = [
      { value: 16, unit: 'px' },
      { value: 1.5, unit: 'rem' },
      { value: 42, unit: null },
    ];
    for (const input of inputs) {
      expect(parseUnitValue(serializeUnitValue(input))).toEqual(input);
    }
  });
});

describe('addUnits', () => {
  it('adds same-unit values', () => {
    expect(addUnits({ value: 10, unit: 'px' }, { value: 5, unit: 'px' })).toEqual({
      ok: true,
      result: { value: 15, unit: 'px' },
    });
  });

  it('preserves unit when one operand is unitless', () => {
    expect(addUnits({ value: 10, unit: 'px' }, { value: 5, unit: null })).toEqual({
      ok: true,
      result: { value: 15, unit: 'px' },
    });
  });

  it('errors on incompatible units', () => {
    const res = addUnits({ value: 10, unit: 'px' }, { value: 5, unit: '%' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/px.*%|%.*px/);
  });
});

describe('subUnits', () => {
  it('subtracts same-unit values', () => {
    expect(subUnits({ value: 10, unit: 'px' }, { value: 5, unit: 'px' })).toEqual({
      ok: true,
      result: { value: 5, unit: 'px' },
    });
  });
});

describe('mulUnits / divUnits', () => {
  it('multiplies unitless by px yielding px', () => {
    expect(mulUnits({ value: 2, unit: null }, { value: 10, unit: 'px' })).toEqual({
      ok: true,
      result: { value: 20, unit: 'px' },
    });
  });

  it('divides px by unitless yielding px', () => {
    expect(divUnits({ value: 20, unit: 'px' }, { value: 4, unit: null })).toEqual({
      ok: true,
      result: { value: 5, unit: 'px' },
    });
  });

  it('divides px by px yielding unitless', () => {
    expect(divUnits({ value: 20, unit: 'px' }, { value: 4, unit: 'px' })).toEqual({
      ok: true,
      result: { value: 5, unit: null },
    });
  });

  it('errors on division by zero', () => {
    const res = divUnits({ value: 5, unit: 'px' }, { value: 0, unit: null });
    expect(res.ok).toBe(false);
  });
});
