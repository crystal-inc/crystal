export type MetricDurationAggregate = Readonly<{
  count: number;
  totalDurationMs: number;
  maxDurationMs: number;
}>;

export function finiteMetricValue(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function metricHighWaterMark(
  current: number,
  candidate: number,
): number {
  return Math.max(finiteMetricValue(current), finiteMetricValue(candidate));
}

export function accumulateMetricDuration(
  current: MetricDurationAggregate | undefined,
  durationMs: number,
): MetricDurationAggregate {
  const value = finiteMetricValue(durationMs);
  return Object.freeze({
    count: (current?.count ?? 0) + 1,
    totalDurationMs: (current?.totalDurationMs ?? 0) + value,
    maxDurationMs: metricHighWaterMark(current?.maxDurationMs ?? 0, value),
  });
}

export function metricRatePerSecond(count: number, elapsedMs: number): number {
  const elapsed = finiteMetricValue(elapsedMs);
  if (elapsed === 0) return 0;
  return (finiteMetricValue(count) * 1_000) / elapsed;
}
