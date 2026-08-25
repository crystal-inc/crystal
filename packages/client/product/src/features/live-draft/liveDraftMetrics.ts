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

type PhaseAggregate = {
  count: number;
  totalDurationMs: number;
  maxDurationMs: number;
};

function duration(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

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
  const phases = new Map<LiveDraftMetricPhase, PhaseAggregate>();
  let runId: string | null = null;
  let identityOverflow = 0;
  let firstTextVisibleAt: number | null = null;
  let firstCanvasVisibleAt: number | null = null;
  let modelEndedAt: number | null = null;
  let finalCanvasVisibleAt: number | null = null;
  let previewCount = 0;
  let terminalReconcileMismatch = false;

  const addBounded = (set: Set<string>, value: string | undefined): void => {
    if (value === undefined || set.has(value)) return;
    if (set.size >= maxIdentities) {
      identityOverflow += 1;
      return;
    }
    set.add(value);
  };

  const snapshot = (): LiveDraftMetricsSnapshotV1 => {
    const elapsedMs = duration(now() - startedAt);
    return Object.freeze({
      runId,
      sectionIds: Object.freeze([...sectionIds]),
      attemptIds: Object.freeze([...attemptIds]),
      artifactIds: Object.freeze([...artifactIds]),
      identityOverflow,
      timeToFirstTextVisibleMs:
        firstTextVisibleAt === null
          ? null
          : duration(firstTextVisibleAt - startedAt),
      timeToFirstCanvasVisibleMs:
        firstCanvasVisibleAt === null
          ? null
          : duration(firstCanvasVisibleAt - startedAt),
      modelEndedToFinalVisibleMs:
        modelEndedAt === null || finalCanvasVisibleAt === null
          ? null
          : duration(finalCanvasVisibleAt - modelEndedAt),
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
        perSecond: elapsedMs === 0 ? 0 : (previewCount * 1_000) / elapsedMs,
      }),
      terminalReconcileMismatch,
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
      aggregate.maxDepth = Math.max(aggregate.maxDepth, state.queued);
      aggregate.maxRetained = Math.max(aggregate.maxRetained, state.retained);
      aggregate.maxOldestQueuedAgeMs = Math.max(
        aggregate.maxOldestQueuedAgeMs,
        duration(state.oldestQueuedAgeMs),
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
      const value = duration(durationMs);
      const aggregate = phases.get(phase) ?? {
        count: 0,
        totalDurationMs: 0,
        maxDurationMs: 0,
      };
      aggregate.count += 1;
      aggregate.totalDurationMs += value;
      aggregate.maxDurationMs = Math.max(aggregate.maxDurationMs, value);
      phases.set(phase, aggregate);
      publish();
    },
    recordTerminalReconcileMismatch(): void {
      terminalReconcileMismatch = true;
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
    Partial<Record<LiveDraftMetricPhase, Readonly<PhaseAggregate>>>
  >;
  previewFrequency: Readonly<{
    count: number;
    elapsedMs: number;
    perSecond: number;
  }>;
  terminalReconcileMismatch: boolean;
}>;
