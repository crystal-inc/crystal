import { describe, expect, it } from 'vitest';
import { parseUnitValue } from '../../../src/variables/resolution/units';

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
