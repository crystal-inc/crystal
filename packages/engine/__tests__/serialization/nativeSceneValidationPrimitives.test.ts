import { describe, expect, it } from 'vitest';
import {
  assertNumber,
  validateRgba,
} from '../../src/serialization/nativeSceneValidationPrimitives';

const NON_FINITE = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

describe('assertNumber', () => {
  it('accepts ordinary finite numbers', () => {
    expect(() => assertNumber(0, 'value')).not.toThrow();
    expect(() => assertNumber(-0, 'value')).not.toThrow();
    expect(() => assertNumber(-12.5, 'value')).not.toThrow();
    expect(() => assertNumber(Number.MAX_SAFE_INTEGER, 'value')).not.toThrow();
  });

  it('rejects non-number values', () => {
    expect(() => assertNumber('1', 'value')).toThrow(
      /value must be a finite number/,
    );
    expect(() => assertNumber(null, 'value')).toThrow(
      /value must be a finite number/,
    );
  });

  // The primitive is the only numeric gate in front of 34 call sites, and every
  // range check downstream is NaN-permeable (all NaN comparisons are false). It
  // must therefore enforce finiteness itself rather than inherit it from the
  // canonicalization pass a caller happens to run first.
  it('rejects all non-finite values', () => {
    for (const value of NON_FINITE) {
      expect(() => assertNumber(value, 'value')).toThrow(
        /value must be a finite number/,
      );
    }
  });
});

describe('validateRgba', () => {
  it('accepts an in-range colour', () => {
    expect(() =>
      validateRgba({ r: 0, g: 0.5, b: 1, a: 1 }, 'color'),
    ).not.toThrow();
  });

  it('rejects out-of-range channels', () => {
    expect(() => validateRgba({ r: 1.5, g: 0, b: 0, a: 1 }, 'color')).toThrow(
      /color\.r must be in the range \[0, 1\]/,
    );
  });

  it('rejects every non-finite channel value', () => {
    for (const value of NON_FINITE) {
      expect(() =>
        validateRgba({ r: value, g: 0, b: 0, a: 1 }, 'color'),
      ).toThrow(/color\.r must be a finite number/);
    }
  });
});
