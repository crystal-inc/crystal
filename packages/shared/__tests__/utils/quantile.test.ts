import { describe, expect, it } from 'vitest';
import { sortedQuantile } from '../../src/utils/quantile.mjs';

describe('sortedQuantile (type 7)', () => {
  it('matches R reference values', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    // R: quantile(1:100, c(.5, .95, .99)) → 50.5, 95.05, 99.01
    expect(sortedQuantile(hundred, 0.5)).toBeCloseTo(50.5, 10);
    expect(sortedQuantile(hundred, 0.95)).toBeCloseTo(95.05, 10);
    expect(sortedQuantile(hundred, 0.99)).toBeCloseTo(99.01, 10);
    // R: quantile(c(1, 2, 4, 8), .95) → 7.4
    expect(sortedQuantile([1, 2, 4, 8], 0.95)).toBeCloseTo(7.4, 10);
  });

  it('clamps the fraction and handles degenerate samples', () => {
    expect(sortedQuantile([1, 2, 4, 8], -1)).toBe(1);
    expect(sortedQuantile([1, 2, 4, 8], 2)).toBe(8);
    expect(sortedQuantile([42], 0.95)).toBe(42);
    expect(Number.isNaN(sortedQuantile([], 0.95))).toBe(true);
  });
});
