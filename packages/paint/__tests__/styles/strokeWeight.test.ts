import { perSideValue, uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import {
  type StrokeWeight,
  collapseStrokeWeight,
  isValidStrokeWeight,
  parseStrokeWeight,
  strokeScalarWidth,
} from '../../src/index';

const PER_SIDE: StrokeWeight = perSideValue({
  top: 1,
  right: 2,
  bottom: 3,
  left: 4,
});

describe('strokeScalarWidth', () => {
  it('uses the uniform value', () => {
    expect(strokeScalarWidth(uniformValue(5))).toBe(5);
  });

  it('uses the largest side for per-side strokes', () => {
    expect(strokeScalarWidth(PER_SIDE)).toBe(4);
  });
});

describe('collapseStrokeWeight', () => {
  it('collapses equal sides to a uniform value', () => {
    expect(
      collapseStrokeWeight(
        perSideValue({ top: 2, right: 2, bottom: 2, left: 2 }),
      ),
    ).toEqual(uniformValue(2));
  });

  it('preserves unequal sides', () => {
    expect(collapseStrokeWeight(PER_SIDE)).toEqual(PER_SIDE);
  });

  it('preserves a uniform value', () => {
    expect(collapseStrokeWeight(uniformValue(1))).toEqual(uniformValue(1));
  });
});

describe('isValidStrokeWeight', () => {
  it('accepts valid uniform and per-side values', () => {
    expect(isValidStrokeWeight(uniformValue(0))).toBe(true);
    expect(isValidStrokeWeight(PER_SIDE)).toBe(true);
  });

  it('rejects non-finite or negative values', () => {
    expect(isValidStrokeWeight(uniformValue(-1))).toBe(false);
    expect(isValidStrokeWeight(uniformValue(NaN))).toBe(false);
    expect(isValidStrokeWeight(uniformValue(Infinity))).toBe(false);
    expect(
      isValidStrokeWeight(
        perSideValue({ top: 1, right: -1, bottom: 1, left: 1 }),
      ),
    ).toBe(false);
  });
});

describe('parseStrokeWeight', () => {
  it('decodes canonical uniform and per-side values', () => {
    expect(parseStrokeWeight({ kind: 'uniform', value: 2 })).toEqual(
      uniformValue(2),
    );
    expect(
      parseStrokeWeight({
        kind: 'per-side',
        values: { top: 1, right: 2, bottom: 3, left: 4 },
      }),
    ).toEqual(PER_SIDE);
  });

  it('rejects invalid and legacy values', () => {
    expect(parseStrokeWeight(2)).toBeNull();
    expect(parseStrokeWeight(null)).toBeNull();
    expect(parseStrokeWeight({ kind: 'other' })).toBeNull();
    expect(parseStrokeWeight({ kind: 'uniform', value: -1 })).toBeNull();
    expect(
      parseStrokeWeight({
        kind: 'per-side',
        values: { top: 1, right: 2, bottom: NaN, left: 4 },
      }),
    ).toBeNull();
  });
});
