import { describe, it, expect } from 'vitest';
import { percentile, summarizeFrames } from '@/features/editor/bench/metrics';

describe('percentile', () => {
  it('interpolates between order statistics (Hyndman & Fan type 7, R default)', () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    // R: quantile(1:100, c(.5, .95, .99)) → 50.5, 95.05, 99.01
    expect(percentile(sorted, 50)).toBeCloseTo(50.5, 10);
    expect(percentile(sorted, 95)).toBeCloseTo(95.05, 10);
    expect(percentile(sorted, 99)).toBeCloseTo(99.01, 10);
    // R: quantile(c(1, 2, 4, 8), .95) → 7.4
    expect(percentile([1, 2, 4, 8], 95)).toBeCloseTo(7.4, 10);
    expect(percentile([1, 2, 4, 8], 0)).toBe(1);
    expect(percentile([1, 2, 4, 8], 100)).toBe(8);
  });
  it('handles a single element and an empty array', () => {
    expect(percentile([42], 95)).toBe(42);
    expect(Number.isNaN(percentile([], 95))).toBe(true);
  });
});

describe('summarizeFrames', () => {
  it('computes p50/p95/p99 and long-frame thresholds from raw deltas', () => {
    const deltas = [8, 8, 8, 8, 8, 8, 8, 8, 20, 40]; // ms
    const s = summarizeFrames(deltas);
    expect(s.count).toBe(10);
    expect(s.p50).toBe(8);
    expect(s.p95).toBeCloseTo(31, 10);
    expect(s.over16).toBe(2);
    expect(s.over33).toBe(1);
  });
});
