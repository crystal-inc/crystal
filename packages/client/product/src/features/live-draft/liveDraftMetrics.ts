import {
  accumulateMetricDuration,
  finiteMetricValue,
  metricHighWaterMark,
  metricRatePerSecond,
  type MetricDurationAggregate,
} from '@repo/shared';
import type { DraftWorkLaneStateV1 } from './draftWorkLane';

export type LiveDraftMetricLane = 'textActivity' | 'canvas';
export type LiveDraftMetricPhase = 'projection';

type LaneAggregate = {
  capacity: number;
  accepted: number;
  visiblyApplied: number;
  discarded: number;
  rejected: number;
  maxDepth: number;
  maxRetained: number;
  maxOldestQueuedAgeMs: number;
};

/** Privacy-safe run metrics: its API accepts identities, counters, and timings, never content. */
export function createLiveDraftMetrics(input: {
  readonly now?: () => number;
  readonly maxIdentities?: number;
  readonly observe?: (snapshot: LiveDraftMetricsSnapshotV1) => void;
}) {
  const now = input.now ?? (() => performance.now());
  const startedAt = now();
  const maxIdentities = input.maxIdentities ?? 64;
  const sectionIds = new Set<string>();
  const attemptIds = new Set<string>();
  const artifactIds = new Set<string>();
  const lanes = new Map<LiveDraftMetricLane, LaneAggregate>();
  const phases = new Map<LiveDraftMetricPhase, MetricDurationAggregate>();
  let runId: string | null = null;
  let identityOverflow = 0;
  let firstTextVisibleAt: number | null = null;
  let firstCanvasVisibleAt: number | null = null;
  let modelEndedAt: number | null = null;
  let finalCanvasVisibleAt: number | null = null;
  let previewCount = 0;
  let terminalReconcileMismatch = false;
  let terminalProjectionFailures = 0;

  const addBounded = (set: Set<string>, value: string | undefined): void => {
    if (value === undefined || set.has(value)) return;
    if (set.size >= maxIdentities) {
      identityOverflow += 1;
      return;
    }
    set.add(value);
  };

  const snapshot = (): LiveDraftMetricsSnapshotV1 => {
    const elapsedMs = finiteMetricValue(now() - startedAt);
    return Object.freeze({
      runId,
      sectionIds: Object.freeze([...sectionIds]),
      attemptIds: Object.freeze([...attemptIds]),
      artifactIds: Object.freeze([...artifactIds]),
      identityOverflow,
      timeToFirstTextVisibleMs:
        firstTextVisibleAt === null
          ? null
          : finiteMetricValue(firstTextVisibleAt - startedAt),
      timeToFirstCanvasVisibleMs:
        firstCanvasVisibleAt === null
          ? null
          : finiteMetricValue(firstCanvasVisibleAt - startedAt),
      modelEndedToFinalVisibleMs:
        modelEndedAt === null || finalCanvasVisibleAt === null
          ? null
          : finiteMetricValue(finalCanvasVisibleAt - modelEndedAt),
      lanes: Object.freeze(
        Object.fromEntries(
          [...lanes].map(([lane, aggregate]) => [
            lane,
            Object.freeze({ ...aggregate }),
          ]),
        ),
      ),
      phases: Object.freeze(
        Object.fromEntries(
          [...phases].map(([phase, aggregate]) => [
            phase,
            Object.freeze({ ...aggregate }),
          ]),
        ),
      ),
      previewFrequency: Object.freeze({
        count: previewCount,
        elapsedMs,
        perSecond: metricRatePerSecond(previewCount, elapsedMs),
      }),
      terminalReconcileMismatch,
      terminalProjectionFailures,
    });
  };

  const publish = (): void => {
    try {
      input.observe?.(snapshot());
    } catch {
      // Metrics cannot affect run authority.
    }
  };

  return Object.freeze({
    recordIdentity(
      identity: Readonly<{
        runId: string;
        sectionId?: string;
        attemptId?: string;
        artifactId?: string;
      }>,
    ): void {
      runId ??= identity.runId;
      addBounded(sectionIds, identity.sectionId);
      addBounded(attemptIds, identity.attemptId);
      addBounded(artifactIds, identity.artifactId);
      publish();
    },
    recordLane(lane: LiveDraftMetricLane, state: DraftWorkLaneStateV1): void {
      const aggregate = lanes.get(lane) ?? {
        capacity: state.capacity,
        accepted: 0,
        visiblyApplied: 0,
        discarded: 0,
        rejected: 0,
        maxDepth: 0,
        maxRetained: 0,
        maxOldestQueuedAgeMs: 0,
      };
      aggregate.capacity = state.capacity;
      aggregate.accepted = Math.max(aggregate.accepted, state.accepted);
      aggregate.visiblyApplied = Math.max(
        aggregate.visiblyApplied,
        state.visiblyApplied,
      );
      aggregate.discarded = Math.max(aggregate.discarded, state.discarded);
      aggregate.rejected = Math.max(aggregate.rejected, state.rejected);
      aggregate.maxDepth = metricHighWaterMark(
        aggregate.maxDepth,
        state.queued,
      );
      aggregate.maxRetained = metricHighWaterMark(
        aggregate.maxRetained,
        state.retained,
      );
      aggregate.maxOldestQueuedAgeMs = metricHighWaterMark(
        aggregate.maxOldestQueuedAgeMs,
        state.oldestQueuedAgeMs,
      );
      lanes.set(lane, aggregate);
      publish();
    },
    recordFirstTextVisible(): void {
      firstTextVisibleAt ??= now();
      publish();
    },
    recordCanvasVisible(): void {
      const visibleAt = now();
      firstCanvasVisibleAt ??= visibleAt;
      previewCount += 1;
      publish();
    },
    recordModelEnded(): void {
      modelEndedAt ??= now();
      publish();
    },
    recordFinalCanvasVisible(): void {
      finalCanvasVisibleAt ??= now();
      publish();
    },
    recordPhase(phase: LiveDraftMetricPhase, durationMs: number): void {
      phases.set(
        phase,
        accumulateMetricDuration(phases.get(phase), durationMs),
      );
      publish();
    },
    recordTerminalReconcileMismatch(): void {
      terminalReconcileMismatch = true;
      publish();
    },
    recordTerminalProjectionFailure(): void {
      terminalProjectionFailures += 1;
      publish();
    },
    snapshot,
  });
}

export type LiveDraftMetricsSnapshotV1 = Readonly<{
  runId: string | null;
  sectionIds: readonly string[];
  attemptIds: readonly string[];
  artifactIds: readonly string[];
  identityOverflow: number;
  timeToFirstTextVisibleMs: number | null;
  timeToFirstCanvasVisibleMs: number | null;
  modelEndedToFinalVisibleMs: number | null;
  lanes: Readonly<
    Partial<Record<LiveDraftMetricLane, Readonly<LaneAggregate>>>
  >;
  phases: Readonly<
    Partial<Record<LiveDraftMetricPhase, Readonly<MetricDurationAggregate>>>
  >;
  previewFrequency: Readonly<{
    count: number;
    elapsedMs: number;
    perSecond: number;
  }>;
  terminalReconcileMismatch: boolean;
  terminalProjectionFailures: number;
}>;
