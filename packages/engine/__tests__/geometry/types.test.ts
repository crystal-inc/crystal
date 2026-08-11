import { describe, expect, it } from 'vitest';
import { isFinitePoint } from '../../src/geometry';

describe('isFinitePoint', () => {
  it.each([
    ['x', Number.POSITIVE_INFINITY],
    ['x', Number.NaN],
    ['y', Number.NEGATIVE_INFINITY],
    ['y', Number.NaN],
  ] as const)('rejects a point whose %s coordinate is %s', (field, value) => {
    expect(isFinitePoint({ x: 17, y: -23, [field]: value })).toBe(false);
  });

  it('accepts finite coordinates including negative zero and the numeric limits', () => {
    expect(isFinitePoint({ x: -0, y: Number.MAX_VALUE })).toBe(true);
    expect(isFinitePoint({ x: -Number.MAX_VALUE, y: Number.MIN_VALUE })).toBe(
      true,
    );
  });
});
