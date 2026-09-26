import type { NativeInvokeTimingSample } from '@/platform';

export interface NativeQueueReadout {
  readonly count: number;
  readonly waitP50: number;
  readonly waitP95: number;
  readonly waitMax: number;
  readonly serviceP50: number;
  readonly serviceP95: number;
  readonly serviceMax: number;
  readonly totalP50: number;
  readonly totalP95: number;
  readonly totalMax: number;
  readonly latestBacklog: number;
  readonly coalescedTotal: number;
  readonly inFlightCount: number;
  readonly rejectedCount: number;
  readonly closedCount: number;
}

export const EMPTY_NATIVE_QUEUE_READOUT: NativeQueueReadout = Object.freeze({
  count: 0,
  waitP50: 0,
  waitP95: 0,
  waitMax: 0,
  serviceP50: 0,
  serviceP95: 0,
  serviceMax: 0,
  totalP50: 0,
  totalP95: 0,
  totalMax: 0,
  latestBacklog: 0,
  coalescedTotal: 0,
  inFlightCount: 0,
  rejectedCount: 0,
  closedCount: 0,
});

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ]!;
}

function distribution(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    max: sorted.at(-1) ?? 0,
  };
}

/**
 * Summarise completed native state commits. `survivorWaitMs` is used instead
 * of the original request age: after coalescing it measures how long the state
 * the user can still see actually waited. `serviceMs` is the native apply + ack.
 */
export function nativeQueueReadout(
  samples: readonly NativeInvokeTimingSample[],
): NativeQueueReadout {
  const frameCommits = samples.filter(
    (sample) => sample.command === 'frame_commit',
  );
  const completed = frameCommits.filter(
    (sample) =>
      sample.phase === 'fulfilled' &&
      sample.serviceMs !== undefined,
  );
  const dispatched = new Set<number>();
  let rejectedCount = 0;
  let closedCount = 0;
  for (const sample of frameCommits) {
    if (sample.phase === 'dispatch') {
      dispatched.add(sample.invocationSeq);
      continue;
    }
    dispatched.delete(sample.invocationSeq);
    if (sample.phase === 'rejected') rejectedCount += 1;
    if (sample.phase === 'closed') closedCount += 1;
  }
  if (
    completed.length === 0 &&
    dispatched.size === 0 &&
    rejectedCount === 0 &&
    closedCount === 0
  ) {
    return EMPTY_NATIVE_QUEUE_READOUT;
  }

  const waits = distribution(completed.map((sample) => sample.survivorWaitMs));
  const services = distribution(completed.map((sample) => sample.serviceMs!));
  const totals = distribution(
    completed.map((sample) => sample.survivorWaitMs + sample.serviceMs!),
  );
  const latest = frameCommits.at(-1)!;
  return {
    count: completed.length,
    waitP50: waits.p50,
    waitP95: waits.p95,
    waitMax: waits.max,
    serviceP50: services.p50,
    serviceP95: services.p95,
    serviceMax: services.max,
    totalP50: totals.p50,
    totalP95: totals.p95,
    totalMax: totals.max,
    latestBacklog: latest.pendingAtDispatch,
    coalescedTotal: completed.reduce(
      (total, sample) => total + sample.coalescedTotal,
      0,
    ),
    inFlightCount: dispatched.size,
    rejectedCount,
    closedCount,
  };
}
