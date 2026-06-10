import { describe, it, expect } from 'vitest';
import { percentile, summarizeFrames } from '@/features/editor/bench/metrics';

describe('percentile', () => {
  it('zwraca wartość p95 z posortowanej tablicy', () => {
    const sorted = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    expect(percentile(sorted, 50)).toBe(50);
    expect(percentile(sorted, 95)).toBe(95);
    expect(percentile(sorted, 99)).toBe(99);
  });
  it('radzi sobie z 1 elementem i pustą tablicą', () => {
    expect(percentile([42], 95)).toBe(42);
    expect(Number.isNaN(percentile([], 95))).toBe(true);
  });
});

describe('summarizeFrames', () => {
  it('liczy p50/p95/p99 i progi long-frames z surowych delt', () => {
    const deltas = [8, 8, 8, 8, 8, 8, 8, 8, 20, 40]; // ms
    const s = summarizeFrames(deltas);
    expect(s.count).toBe(10);
    expect(s.p50).toBe(8);
    expect(s.over16).toBe(2);
    expect(s.over33).toBe(1);
  });
});
