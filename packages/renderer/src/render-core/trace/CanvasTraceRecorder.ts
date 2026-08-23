import {
  BoundedTraceRing,
  type TraceRingDroppedScope,
} from './BoundedTraceRing';
import {
  decodeTraceIncidentId,
  decodeTraceSiteId,
  makeTraceRef,
  validateCausalInteger,
  type BoundedNodeSampleV2,
  type ProfilerHealthV2,
  type TraceAction,
  type TraceIncidentId,
  type TraceMode,
  type TracePriority,
  type TraceProducerId,
  type TraceReason,
  type TraceRecordKind,
  type TraceRecordV2,
  type TraceRef,
  type TraceSiteId,
  type TraceSubject,
  type TraceSubjectSampleV2,
} from './traceTypes';

const DEFAULT_LIGHT_MAX_AGE_MS = 2_000;
const DEFAULT_LIGHT_MAX_BYTES = 8 * 1024 * 1024;
const POST_TRIGGER_MS = 1_000;
const MAX_INCIDENT_DURATION_MS = 5_000;
const MAX_INCIDENT_BYTES = 32 * 1024 * 1024;
const MAX_TOP_SUBJECTS = 8;
const MAX_NODE_SAMPLE = 16;

export interface CanvasTraceRecorderOptions {
  readonly producerId: TraceProducerId;
  readonly nowMonotonicMs: () => number;
  readonly encodeRecord: (record: TraceRecordV2) => Uint8Array;
  readonly lightMaxAgeMs?: number;
  readonly lightMaxBytes?: number;
}

export interface TraceSessionContext {
  readonly sessionId: string;
  readonly sceneId?: string;
  readonly pageId?: string;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
}

export interface TraceSubjectInput {
  readonly key: string;
  readonly score: number;
  readonly nodeIds?: readonly string[];
}

export interface TraceRecordInput {
  readonly kind: TraceRecordKind;
  readonly priority: TracePriority;
  readonly scope: string;
  readonly siteId?: TraceSiteId;
  readonly action?: TraceAction;
  readonly subject?: TraceSubject;
  readonly reason?: TraceReason;
  readonly causeRef?: TraceRef;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
  readonly subjects?: readonly TraceSubjectInput[];
  readonly nodeIds?: readonly string[];
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface TraceCommitContextInput {
  readonly causeRef?: TraceRef;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
  readonly siteId?: TraceSiteId;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface TraceTriggerInput {
  readonly source: 'manual' | 'automatic';
  readonly reason: TraceReason;
  readonly scope?: string;
}

export interface TraceRecorderDrain {
  readonly records: readonly TraceRecordV2[];
  readonly health: ProfilerHealthV2;
}

interface StoredTraceRecord {
  readonly record: TraceRecordV2;
  readonly encodedBytes: number;
  readonly dropScope: string;
}

type RecorderState = 'off' | 'light' | 'deep';

function requireFiniteNonNegative(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return value;
}

function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function fnv1a32(strings: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const value of strings) {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      hash ^= code & 0xff;
      hash = Math.imul(hash, 0x01000193);
      hash ^= code >>> 8;
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a32:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function createBoundedNodeSample(
  nodeIds: readonly string[],
): BoundedNodeSampleV2 {
  const canonicalIds = [...new Set(nodeIds)].sort(compareStable);
  return {
    ids: canonicalIds.slice(0, MAX_NODE_SAMPLE),
    total: canonicalIds.length,
    digest: fnv1a32(canonicalIds),
  };
}

function selectTopSubjects(
  subjects: readonly TraceSubjectInput[],
): readonly TraceSubjectSampleV2[] {
  return [...subjects]
    .map((subject) => {
      if (!Number.isFinite(subject.score)) {
        throw new TypeError('subject score must be finite');
      }
      return {
        key: subject.key,
        score: subject.score,
        ...(subject.nodeIds === undefined
          ? {}
          : { nodeSample: createBoundedNodeSample(subject.nodeIds) }),
      };
    })
    .sort(
      (left, right) =>
        right.score - left.score || compareStable(left.key, right.key),
    )
    .slice(0, MAX_TOP_SUBJECTS);
}

function scopeKey(
  drop: Pick<TraceRingDroppedScope, 'priority' | 'scope'>,
): string {
  return `${drop.priority}\u0000${drop.scope}`;
}

export class CanvasTraceRecorder {
  readonly #producerId: TraceProducerId;
  readonly #nowMonotonicMs: () => number;
  readonly #encodeRecord: (record: TraceRecordV2) => Uint8Array;
  readonly #lightMaxAgeMs: number;
  readonly #lightMaxBytes: number;

  #state: RecorderState = 'off';
  #sessionContext: TraceSessionContext | null = null;
  #nextProducerSeq = 1;
  #nextIncidentId = 1;
  #lightRing: BoundedTraceRing<StoredTraceRecord>;
  #incidentRing: BoundedTraceRing<StoredTraceRecord> | null = null;
  #incidentId: TraceIncidentId | null = null;
  #incidentStartedAtMs = 0;
  #deepUntilMs = 0;
  #completedIncidentRecords: readonly TraceRecordV2[] = [];
  #completedIncidentBytes = 0;
  readonly #observedDrops = new WeakMap<
    BoundedTraceRing<StoredTraceRecord>,
    Map<string, number>
  >();
  readonly #dropTotals: Partial<Record<TracePriority, number>> = {};
  readonly #dropTotalsByScope = new Map<string, TraceRingDroppedScope>();
  readonly #pendingDrops = new Map<string, TraceRingDroppedScope>();

  constructor(options: CanvasTraceRecorderOptions) {
    this.#producerId = options.producerId;
    this.#nowMonotonicMs = options.nowMonotonicMs;
    this.#encodeRecord = options.encodeRecord;
    this.#lightMaxAgeMs = requireFiniteNonNegative(
      options.lightMaxAgeMs ?? DEFAULT_LIGHT_MAX_AGE_MS,
      'lightMaxAgeMs',
    );
    this.#lightMaxBytes = requireFiniteNonNegative(
      options.lightMaxBytes ?? DEFAULT_LIGHT_MAX_BYTES,
      'lightMaxBytes',
    );
    this.#lightRing = this.#newLightRing();
  }

  mode(): RecorderState {
    this.#refreshMode();
    return this.#state;
  }

  startLight(context: TraceSessionContext): void {
    if (this.#state !== 'off')
      throw new Error('trace recorder is already active');
    if (context.sessionId.length === 0)
      throw new TypeError('sessionId must not be empty');
    this.#validateSessionContext(context);
    this.#resetSessionState();
    this.#sessionContext = { ...context };
    this.#state = 'light';
  }

  record(input: TraceRecordInput): TraceRef | null {
    this.#refreshMode();
    if (this.#state === 'off') return null;
    this.#flushPendingDrops();
    return this.#admitInput(input);
  }

  recordCommitContext(input: TraceCommitContextInput): TraceRef | null {
    return this.record({
      kind: 'trace-context',
      priority: 'correctness',
      scope: 'frame-commit',
      siteId: input.siteId ?? decodeTraceSiteId(3),
      action: 'submit',
      subject: 'commit',
      reason: 'manual',
      ...(input.causeRef === undefined ? {} : { causeRef: input.causeRef }),
      ...(input.sceneRevision === undefined
        ? {}
        : { sceneRevision: input.sceneRevision }),
      ...(input.viewportRevision === undefined
        ? {}
        : { viewportRevision: input.viewportRevision }),
      ...(input.inputSeq === undefined ? {} : { inputSeq: input.inputSeq }),
      ...(input.gestureSeq === undefined
        ? {}
        : { gestureSeq: input.gestureSeq }),
      ...(input.scenarioStepSeq === undefined
        ? {}
        : { scenarioStepSeq: input.scenarioStepSeq }),
      payload: input.payload ?? {},
    });
  }

  trigger(input: TraceTriggerInput): TraceIncidentId | null {
    this.#refreshMode();
    if (this.#state === 'off') return null;
    const now = this.#readNow();
    if (this.#state === 'deep') {
      this.#deepUntilMs = Math.min(
        this.#incidentStartedAtMs + MAX_INCIDENT_DURATION_MS,
        Math.max(this.#deepUntilMs, now + POST_TRIGGER_MS),
      );
      return this.#incidentId;
    }
    if (this.#incidentId !== null || this.#completedIncidentRecords.length > 0)
      return null;

    this.#flushPendingDrops();
    const incidentId = decodeTraceIncidentId(this.#nextIncidentId);
    const incidentRing = new BoundedTraceRing<StoredTraceRecord>({
      maxAgeMs: Number.MAX_SAFE_INTEGER,
      maxBytes: MAX_INCIDENT_BYTES,
      now: this.#nowMonotonicMs,
    });
    for (const stored of this.#lightRing.snapshot().records) {
      incidentRing.push({
        record: stored,
        priority: stored.record.priority,
        encodedBytes: stored.encodedBytes,
        dropScope: stored.dropScope,
      });
    }

    this.#incidentRing = incidentRing;
    this.#incidentId = incidentId;
    this.#incidentStartedAtMs = now;
    this.#deepUntilMs = now + POST_TRIGGER_MS;
    this.#state = 'deep';
    const ref = this.#admitInput({
      kind: 'incident-start',
      priority: 'correctness',
      scope: input.scope ?? 'incident',
      action: 'signal',
      subject: 'profiler',
      reason: input.reason,
      payload: {
        source: input.source,
      },
    });
    if (ref === null) {
      this.#incidentRing = null;
      this.#incidentId = null;
      this.#state = 'light';
      return null;
    }

    this.#nextIncidentId += 1;
    this.#lightRing.clear();
    return incidentId;
  }

  stop(): TraceRecorderDrain {
    this.#refreshMode();
    if (this.#state === 'off') {
      return { records: [], health: this.snapshotHealth() };
    }
    this.#flushPendingDrops();
    const records =
      this.#state === 'deep'
        ? this.#records(this.#incidentRing)
        : [
            ...this.#completedIncidentRecords,
            ...this.#records(this.#lightRing),
          ];
    const health = this.snapshotHealth();
    this.#state = 'off';
    this.#sessionContext = null;
    this.#lightRing.clear();
    this.#incidentRing?.clear();
    this.#incidentRing = null;
    return { records, health };
  }

  snapshotHealth(): ProfilerHealthV2 {
    this.#refreshMode();
    this.#syncDrops(this.#lightRing);
    if (this.#incidentRing !== null) this.#syncDrops(this.#incidentRing);
    return {
      dropped: { ...this.#dropTotals },
      droppedByScope: [...this.#dropTotalsByScope.values()].sort(
        (left, right) =>
          compareStable(left.scope, right.scope) ||
          ['performance', 'correctness', 'health'].indexOf(left.priority) -
            ['performance', 'correctness', 'health'].indexOf(right.priority),
      ),
      lightRetainedRecords: this.#lightRing.snapshot().records.length,
      lightRetainedBytes: this.#lightRing.retainedBytes(),
      incidentBytes:
        this.#incidentRing?.retainedBytes() ?? this.#completedIncidentBytes,
    };
  }

  #admitInput(input: TraceRecordInput): TraceRef | null {
    const session = this.#sessionContext;
    if (session === null || this.#state === 'off') return null;
    const now = this.#readNow();
    this.#validateInputContext(input);
    const ref = makeTraceRef(this.#producerId, this.#nextProducerSeq);
    const mode: TraceMode = this.#state === 'deep' ? 'deep' : 'light';
    const record: TraceRecordV2 = {
      v: 2,
      kind: input.kind,
      priority: input.priority,
      mode,
      producerId: ref.producerId,
      producerSeq: ref.producerSeq,
      monotonicMs: now,
      sessionId: session.sessionId,
      ...(session.sceneId === undefined ? {} : { sceneId: session.sceneId }),
      ...(session.pageId === undefined ? {} : { pageId: session.pageId }),
      ...(this.#state !== 'deep' || this.#incidentId === null
        ? {}
        : { incidentId: this.#incidentId }),
      ...(input.siteId === undefined ? {} : { siteId: input.siteId }),
      ...(input.action === undefined ? {} : { action: input.action }),
      ...(input.subject === undefined ? {} : { subject: input.subject }),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.causeRef === undefined ? {} : { causeRef: input.causeRef }),
      ...this.#causalFields(session, input),
      ...(input.subjects === undefined
        ? {}
        : { subjects: selectTopSubjects(input.subjects) }),
      ...(input.nodeIds === undefined
        ? {}
        : { nodeSample: createBoundedNodeSample(input.nodeIds) }),
      payload: input.payload ?? {},
    };
    const encodedBytes = this.#encodeRecord(record).byteLength;
    const ring = this.#activeRing();
    const admitted = ring.push({
      record: { record, encodedBytes, dropScope: input.scope },
      priority: input.priority,
      encodedBytes,
      dropScope: input.scope,
    });
    this.#syncDrops(ring);
    if (!admitted) return null;
    this.#nextProducerSeq += 1;
    return ref;
  }

  #activeRing(): BoundedTraceRing<StoredTraceRecord> {
    if (this.#state === 'deep') {
      if (this.#incidentRing === null)
        throw new Error('deep recorder has no incident ring');
      return this.#incidentRing;
    }
    return this.#lightRing;
  }

  #flushPendingDrops(): void {
    if (this.#pendingDrops.size === 0 || this.#state === 'off') return;
    const consumed = new Map(this.#pendingDrops);
    const drops = [...consumed.values()].sort(
      (left, right) =>
        compareStable(left.scope, right.scope) ||
        compareStable(left.priority, right.priority),
    );
    const admitted = this.#admitInput({
      kind: 'records-dropped',
      priority: 'health',
      scope: 'recorder-health',
      action: 'drop',
      subject: 'profiler',
      reason: 'records-dropped',
      payload: { drops },
    });
    if (admitted === null) return;
    for (const [key, drop] of consumed) {
      const current = this.#pendingDrops.get(key);
      if (current === undefined) continue;
      const remaining = current.count - drop.count;
      if (remaining <= 0) this.#pendingDrops.delete(key);
      else this.#pendingDrops.set(key, { ...current, count: remaining });
    }
  }

  #syncDrops(ring: BoundedTraceRing<StoredTraceRecord>): void {
    const observed = this.#observedDrops.get(ring) ?? new Map<string, number>();
    for (const drop of ring.droppedByScope()) {
      const key = scopeKey(drop);
      const delta = drop.count - (observed.get(key) ?? 0);
      observed.set(key, drop.count);
      if (delta <= 0) continue;
      this.#dropTotals[drop.priority] =
        (this.#dropTotals[drop.priority] ?? 0) + delta;
      this.#incrementScopedDrop(this.#dropTotalsByScope, drop, delta);
      this.#incrementScopedDrop(this.#pendingDrops, drop, delta);
    }
    this.#observedDrops.set(ring, observed);
  }

  #incrementScopedDrop(
    target: Map<string, TraceRingDroppedScope>,
    drop: TraceRingDroppedScope,
    delta: number,
  ): void {
    const key = scopeKey(drop);
    const previous = target.get(key);
    target.set(key, { ...drop, count: (previous?.count ?? 0) + delta });
  }

  #refreshMode(): void {
    if (this.#state !== 'deep') return;
    const now = this.#readNow();
    if (now < this.#deepUntilMs) return;
    this.#completedIncidentRecords = this.#records(this.#incidentRing);
    this.#completedIncidentBytes = this.#incidentRing?.retainedBytes() ?? 0;
    this.#incidentRing?.clear();
    this.#incidentRing = null;
    this.#state = 'light';
  }

  #records(
    ring: BoundedTraceRing<StoredTraceRecord> | null,
  ): readonly TraceRecordV2[] {
    return ring?.snapshot().records.map((stored) => stored.record) ?? [];
  }

  #readNow(): number {
    return requireFiniteNonNegative(this.#nowMonotonicMs(), 'nowMonotonicMs()');
  }

  #newLightRing(): BoundedTraceRing<StoredTraceRecord> {
    return new BoundedTraceRing({
      maxAgeMs: this.#lightMaxAgeMs,
      maxBytes: this.#lightMaxBytes,
      now: this.#nowMonotonicMs,
    });
  }

  #resetSessionState(): void {
    this.#nextProducerSeq = 1;
    this.#nextIncidentId = 1;
    this.#lightRing = this.#newLightRing();
    this.#incidentRing = null;
    this.#incidentId = null;
    this.#completedIncidentRecords = [];
    this.#completedIncidentBytes = 0;
    for (const priority of ['performance', 'correctness', 'health'] as const) {
      delete this.#dropTotals[priority];
    }
    this.#dropTotalsByScope.clear();
    this.#pendingDrops.clear();
  }

  #validateSessionContext(context: TraceSessionContext): void {
    for (const [field, value] of Object.entries({
      sceneRevision: context.sceneRevision,
      viewportRevision: context.viewportRevision,
      inputSeq: context.inputSeq,
      gestureSeq: context.gestureSeq,
      scenarioStepSeq: context.scenarioStepSeq,
    })) {
      if (value !== undefined) validateCausalInteger(value, field);
    }
  }

  #validateInputContext(input: TraceRecordInput): void {
    for (const [field, value] of Object.entries({
      sceneRevision: input.sceneRevision,
      viewportRevision: input.viewportRevision,
      inputSeq: input.inputSeq,
      gestureSeq: input.gestureSeq,
      scenarioStepSeq: input.scenarioStepSeq,
    })) {
      if (value !== undefined) validateCausalInteger(value, field);
    }
  }

  #causalFields(
    session: TraceSessionContext,
    input: TraceRecordInput,
  ): Pick<
    TraceRecordV2,
    | 'sceneRevision'
    | 'viewportRevision'
    | 'inputSeq'
    | 'gestureSeq'
    | 'scenarioStepSeq'
  > {
    const sceneRevision = input.sceneRevision ?? session.sceneRevision;
    const viewportRevision = input.viewportRevision ?? session.viewportRevision;
    const inputSeq = input.inputSeq ?? session.inputSeq;
    const gestureSeq = input.gestureSeq ?? session.gestureSeq;
    const scenarioStepSeq = input.scenarioStepSeq ?? session.scenarioStepSeq;
    return {
      ...(sceneRevision === undefined ? {} : { sceneRevision }),
      ...(viewportRevision === undefined ? {} : { viewportRevision }),
      ...(inputSeq === undefined ? {} : { inputSeq }),
      ...(gestureSeq === undefined ? {} : { gestureSeq }),
      ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }),
    };
  }
}
