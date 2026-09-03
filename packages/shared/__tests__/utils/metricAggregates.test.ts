import { describe, expect, it } from 'vitest';

import {
  accumulateMetricDuration,
  finiteMetricValue,
  metricHighWaterMark,
  metricRatePerSecond,
} from '../../src/utils/metricAggregates';

describe('metric aggregates', () => {
  it('normalizes finite values and accumulates bounded duration/rate diagnostics', () => {
    expect(finiteMetricValue(Number.POSITIVE_INFINITY)).toBe(0);
    expect(finiteMetricValue(-3)).toBe(0);
    expect(metricHighWaterMark(7, Number.NaN)).toBe(7);
    expect(metricHighWaterMark(7, 12)).toBe(12);
    expect(
      accumulateMetricDuration(accumulateMetricDuration(undefined, 4), 9),
    ).toEqual({ count: 2, totalDurationMs: 13, maxDurationMs: 9 });
    expect(metricRatePerSecond(3, 1_500)).toBe(2);
    expect(metricRatePerSecond(3, 0)).toBe(0);
  });
});
