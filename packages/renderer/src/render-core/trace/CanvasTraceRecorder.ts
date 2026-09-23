import {
  TRACE_ACTIONS,
  TRACE_REASONS,
  TRACE_RECORD_KINDS,
  TRACE_SUBJECTS,
} from './generated/profilerTraceV2';
import {
  BoundedTraceRing,
  type TraceRingDroppedScope,
} from './BoundedTraceRing';
import {
  decodeTraceIncidentId,
  decodeTraceMetricId,
  decodeTraceProducerId,
  decodeTraceProducerSeq,
  decodeTraceRef,
  decodeTraceScopeId,
  decodeTraceSiteId,
  decodeTraceSubjectSampleId,
  makeTraceRef,
  validateCausalInteger,
  LossLedger,
  type BoundedNodeSampleV2,
  type ProfilerHealthV2,
  type TraceAction,
  type TraceIncidentId,
  type TraceMetricFactV2,
  type TraceMode,
  type TracePriority,
  type TraceProducerId,
  type TraceProducerSeq,
  type TraceReason,
  type TraceRecordKind,
  type TraceRecordPayloadV2,
  type TraceRecordV2,
  type TraceRef,
  type TraceScopeId,
  type TraceSiteId,
  type TraceSubject,
  type TraceSubjectSampleId,
  type TraceSubjectSampleV2,
  type TraceSessionStopV2,
} from './traceTypes';

const DEFAULT_LIGHT_MAX_AGE_MS = 2_000;
const DEFAULT_LIGHT_MAX_BYTES = 8 * 1024 * 1024;
const POST_TRIGGER_MS = 1_000;
const MAX_INCIDENT_DURATION_MS = 5_000;
const MAX_INCIDENT_BYTES = 32 * 1024 * 1024;
const MAX_METRIC_FACTS = 32;
const MAX_SUBJECT_INPUTS = 64;
const MAX_TOP_SUBJECTS = 8;
const MAX_NODE_INPUTS = 256;
const MAX_NODE_SAMPLE = 16;
const MAX_OPAQUE_ID_CHARACTERS = 128;
const MAX_OPAQUE_ID_ENCODED_BYTES = 256;

const INCIDENT_SCOPE_ID = decodeTraceScopeId(0);
const RECORDER_HEALTH_SCOPE_ID = decodeTraceScopeId(1);
const FRAME_COMMIT_SCOPE_ID = decodeTraceScopeId(2);
const PRIORITIES: readonly TracePriority[] = [
  'performance',
  'correctness',
  'health',
];
const RECORD_INPUT_KEYS = new Set([
  'kind',
  'priority',
  'scopeId',
  'siteId',
  'action',
  'subject',
  'reason',
  'causeRef',
  'sceneRevision',
  'viewportRevision',
  'inputSeq',
  'gestureSeq',
  'scenarioStepSeq',
  'subjects',
  'nodeIds',
  'facts',
]);
const SESSION_CONTEXT_KEYS = new Set([
  'sessionId',
  'sceneId',
  'pageId',
  'sceneRevision',
  'viewportRevision',
  'inputSeq',
  'gestureSeq',
  'scenarioStepSeq',
]);
const COMMIT_INPUT_KEYS = new Set([
  'causeRef',
  'sceneRevision',
  'viewportRevision',
  'inputSeq',
  'gestureSeq',
  'scenarioStepSeq',
  'siteId',
  'facts',
]);
const TRIGGER_INPUT_KEYS = new Set(['source', 'reason', 'scopeId']);
const SUBJECT_INPUT_KEYS = new Set(['subjectId', 'score', 'nodeIds']);
const METRIC_FACT_KEYS = new Set(['kind', 'metricId', 'value']);
const CAPABILITY_RECORD_KINDS = Object.keys(
  TRACE_RECORD_KINDS,
) as readonly TraceRecordKind[];
const CAPABILITY_ACTIONS = Object.keys(TRACE_ACTIONS) as readonly TraceAction[];
const CAPABILITY_SUBJECTS = Object.keys(
  TRACE_SUBJECTS,
) as readonly TraceSubject[];
const CAPABILITY_REASONS = Object.keys(TRACE_REASONS) as readonly TraceReason[];

export interface CanvasTraceRecorderOptions {
  readonly producerId: TraceProducerId;
  readonly nowMonotonicMs: () => number;
  readonly encodeRecord: (record: TraceRecordV2) => Uint8Array;
  readonly initialProducerSeq?: TraceProducerSeq;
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
  readonly subjectId: TraceSubjectSampleId;
  readonly score: number;
  readonly nodeIds?: readonly string[];
}

export interface TraceRecordInput {
  readonly kind: TraceRecordKind;
  readonly priority: TracePriority;
  readonly scopeId: TraceScopeId;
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
  readonly facts?: readonly TraceMetricFactV2[];
}

export interface TraceCommitContextInput {
  readonly causeRef?: TraceRef;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
  readonly siteId?: TraceSiteId;
  readonly facts?: readonly TraceMetricFactV2[];
}

export interface TraceTriggerInput {
  readonly source: 'manual' | 'automatic';
  readonly reason: TraceReason;
  readonly scopeId?: TraceScopeId;
}

export interface TraceRecorderDrain {
  readonly records: readonly TraceRecordV2[];
  readonly health: ProfilerHealthV2;
  readonly sessionStop: TraceSessionStopV2 | null;
}

export interface TraceRecorderCausalView {
  readonly ref: TraceRef;
  readonly context: Readonly<{
    sceneRevision?: number;
    viewportRevision?: number;
    inputSeq?: number;
    gestureSeq?: number;
    scenarioStepSeq?: number;
  }>;
}

export interface TraceRecorderSnapshot {
  readonly cursor: number;
  readonly records: readonly TraceRecordV2[];
  readonly latest: TraceRecorderCausalView | null;
}

interface StoredTraceRecord {
  readonly record: TraceRecordV2;
  readonly encodedBytes: number;
  readonly dropScope: TraceScopeId;
}

interface PreparedTraceRecordInput {
  readonly kind: TraceRecordKind;
  readonly priority: TracePriority;
  readonly scopeId: TraceScopeId;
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
  readonly subjects?: readonly TraceSubjectSampleV2[];
  readonly nodeSample?: BoundedNodeSampleV2;
  readonly payload: TraceRecordPayloadV2;
  readonly sequenceBase?: TraceProducerSeq;
  readonly recordKinds?: readonly TraceRecordKind[];
  readonly actions?: readonly TraceAction[];
  readonly capabilitySubjects?: readonly TraceSubject[];
  readonly reasons?: readonly TraceReason[];
  readonly losses?: TraceSessionStopV2['losses'];
}

type RecorderState = 'off' | 'light' | 'deep';
type PlainRecord = Record<string, unknown>;

function requireFiniteNonNegative(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${field} must be a finite non-negative number`);
  }
  return value;
}

function compareStable(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const low = value.charCodeAt(index + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

function validateOpaqueId(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${field} must be a non-empty opaque string ID`);
  }
  if (value.length > MAX_OPAQUE_ID_CHARACTERS) {
    throw new TypeError(
      `${field} characters must be at most ${MAX_OPAQUE_ID_CHARACTERS}`,
    );
  }
  let containsControlCharacter = false;
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) <= 0x1f) containsControlCharacter = true;
  }
  if (/[\s/\\]/u.test(value) || containsControlCharacter) {
    throw new TypeError(
      `${field} must not contain whitespace, paths, or control characters`,
    );
  }
  if (utf8ByteLength(value) > MAX_OPAQUE_ID_ENCODED_BYTES) {
    throw new TypeError(
      `${field} encoded bytes must be at most ${MAX_OPAQUE_ID_ENCODED_BYTES}`,
    );
  }
  return value;
}

function assertPlainRecord(value: unknown, label: string): PlainRecord {
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new TypeError(`${label} must be a plain object`);
  }
  return value as PlainRecord;
}

function assertKnownKeys(
  value: PlainRecord,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key in value) {
    if (Object.hasOwn(value, key) && !allowed.has(key)) {
      throw new TypeError(`${label} contains unsupported field ${key}`);
    }
  }
}

function requireCatalogKey<T extends Record<string, number>>(
  value: unknown,
  catalog: T,
  field: string,
): keyof T {
  if (typeof value !== 'string' || !Object.hasOwn(catalog, value)) {
    throw new TypeError(`${field} must be a generated trace enum value`);
  }
  return value;
}

function requirePriority(value: unknown): TracePriority {
  if (
    typeof value !== 'string' ||
    !PRIORITIES.includes(value as TracePriority)
  ) {
    throw new TypeError('priority must be performance, correctness, or health');
  }
  return value as TracePriority;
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

function requireDenseClosedArray(
  value: unknown,
  maxLength: number,
  label: string,
): readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  if (value.length > maxLength) {
    throw new TypeError(`${label} must contain at most ${maxLength} entries`);
  }

  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== value.length + 1) {
    throw new TypeError(`${label} must be a dense closed array`);
  }
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      !('value' in descriptor)
    ) {
      throw new TypeError(`${label} must be a dense closed array`);
    }
  }
  for (const key of ownKeys) {
    if (
      typeof key !== 'string' ||
      (key !== 'length' && (!/^\d+$/u.test(key) || Number(key) >= value.length))
    ) {
      throw new TypeError(`${label} must be a dense closed array`);
    }
  }
  return value;
}

export function createBoundedNodeSample(
  nodeIds: readonly string[],
): BoundedNodeSampleV2 {
  const validatedNodeIds = requireDenseClosedArray(
    nodeIds,
    MAX_NODE_INPUTS,
    'node IDs',
  );
  const uniqueIds = new Set<string>();
  for (const nodeId of validatedNodeIds)
    uniqueIds.add(validateOpaqueId(nodeId, 'node ID'));
  const canonicalIds = [...uniqueIds].sort(compareStable);
  return {
    ids: canonicalIds.slice(0, MAX_NODE_SAMPLE),
    total: canonicalIds.length,
    digest: fnv1a32(canonicalIds),
  };
}

function normalizeMetricFacts(value: unknown): readonly TraceMetricFactV2[] {
  const facts = requireDenseClosedArray(
    value,
    MAX_METRIC_FACTS,
    'metric facts',
  );
  return facts.map((rawFact) => {
    const fact = assertPlainRecord(rawFact, 'metric fact');
    assertKnownKeys(fact, METRIC_FACT_KEYS, 'metric fact');
    const metricId = decodeTraceMetricId(fact.metricId);
    if (fact.kind === 'number') {
      if (typeof fact.value !== 'number' || !Number.isFinite(fact.value)) {
        throw new TypeError('number metric fact value must be a finite number');
      }
      return { kind: 'number', metricId, value: fact.value };
    }
    if (fact.kind === 'boolean') {
      if (typeof fact.value !== 'boolean') {
        throw new TypeError('boolean metric fact value must be boolean');
      }
      return { kind: 'boolean', metricId, value: fact.value };
    }
    if (fact.kind === 'ref') {
      return { kind: 'ref', metricId, value: decodeTraceRef(fact.value) };
    }
    throw new TypeError('metric fact kind must be number, boolean, or ref');
  });
}

function selectTopSubjects(value: unknown): readonly TraceSubjectSampleV2[] {
  const subjects = requireDenseClosedArray(
    value,
    MAX_SUBJECT_INPUTS,
    'subjects',
  );
  return subjects
    .map((rawSubject) => {
      const subject = assertPlainRecord(rawSubject, 'subject input');
      assertKnownKeys(subject, SUBJECT_INPUT_KEYS, 'subject input');
      if (
        typeof subject.score !== 'number' ||
        !Number.isFinite(subject.score)
      ) {
        throw new TypeError('subject score must be a finite number');
      }
      return {
        subjectId: decodeTraceSubjectSampleId(subject.subjectId),
        score: subject.score,
        ...(subject.nodeIds === undefined
          ? {}
          : {
              nodeSample: createBoundedNodeSample(
                subject.nodeIds as readonly string[],
              ),
            }),
      };
    })
    .sort(
      (left, right) =>
        right.score - left.score || left.subjectId - right.subjectId,
    )
    .slice(0, MAX_TOP_SUBJECTS);
}

function normalizeOptionalCausalInteger(
  value: unknown,
  field: string,
): number | undefined {
  return value === undefined
    ? undefined
    : validateCausalInteger(value as number, field);
}

function normalizeRecordInput(
  input: TraceRecordInput,
): PreparedTraceRecordInput {
  const value = assertPlainRecord(input, 'trace record input');
  assertKnownKeys(value, RECORD_INPUT_KEYS, 'trace record input');
  const sceneRevision = normalizeOptionalCausalInteger(
    value.sceneRevision,
    'sceneRevision',
  );
  const viewportRevision = normalizeOptionalCausalInteger(
    value.viewportRevision,
    'viewportRevision',
  );
  const inputSeq = normalizeOptionalCausalInteger(value.inputSeq, 'inputSeq');
  const gestureSeq = normalizeOptionalCausalInteger(
    value.gestureSeq,
    'gestureSeq',
  );
  const scenarioStepSeq = normalizeOptionalCausalInteger(
    value.scenarioStepSeq,
    'scenarioStepSeq',
  );
  const facts =
    value.facts === undefined ? undefined : normalizeMetricFacts(value.facts);
  return {
    kind: requireCatalogKey(
      value.kind,
      TRACE_RECORD_KINDS,
      'kind',
    ) as TraceRecordKind,
    priority: requirePriority(value.priority),
    scopeId: decodeTraceScopeId(value.scopeId),
    ...(value.siteId === undefined
      ? {}
      : { siteId: decodeTraceSiteId(value.siteId) }),
    ...(value.action === undefined
      ? {}
      : {
          action: requireCatalogKey(
            value.action,
            TRACE_ACTIONS,
            'action',
          ) as TraceAction,
        }),
    ...(value.subject === undefined
      ? {}
      : {
          subject: requireCatalogKey(
            value.subject,
            TRACE_SUBJECTS,
            'subject',
          ) as TraceSubject,
        }),
    ...(value.reason === undefined
      ? {}
      : {
          reason: requireCatalogKey(
            value.reason,
            TRACE_REASONS,
            'reason',
          ) as TraceReason,
        }),
    ...(value.causeRef === undefined
      ? {}
      : { causeRef: decodeTraceRef(value.causeRef) }),
    ...(sceneRevision === undefined ? {} : { sceneRevision }),
    ...(viewportRevision === undefined ? {} : { viewportRevision }),
    ...(inputSeq === undefined ? {} : { inputSeq }),
    ...(gestureSeq === undefined ? {} : { gestureSeq }),
    ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }),
    ...(value.subjects === undefined
      ? {}
      : { subjects: selectTopSubjects(value.subjects) }),
    ...(value.nodeIds === undefined
      ? {}
      : {
          nodeSample: createBoundedNodeSample(
            value.nodeIds as readonly string[],
          ),
        }),
    payload:
      facts === undefined ? { kind: 'none' } : { kind: 'metrics', facts },
  };
}

function normalizeSessionContext(
  input: TraceSessionContext,
): TraceSessionContext {
  const value = assertPlainRecord(input, 'trace session context');
  assertKnownKeys(value, SESSION_CONTEXT_KEYS, 'trace session context');
  const sceneRevision = normalizeOptionalCausalInteger(
    value.sceneRevision,
    'sceneRevision',
  );
  const viewportRevision = normalizeOptionalCausalInteger(
    value.viewportRevision,
    'viewportRevision',
  );
  const inputSeq = normalizeOptionalCausalInteger(value.inputSeq, 'inputSeq');
  const gestureSeq = normalizeOptionalCausalInteger(
    value.gestureSeq,
    'gestureSeq',
  );
  const scenarioStepSeq = normalizeOptionalCausalInteger(
    value.scenarioStepSeq,
    'scenarioStepSeq',
  );
  return {
    sessionId: validateOpaqueId(value.sessionId, 'sessionId'),
    ...(value.sceneId === undefined
      ? {}
      : { sceneId: validateOpaqueId(value.sceneId, 'sceneId') }),
    ...(value.pageId === undefined
      ? {}
      : { pageId: validateOpaqueId(value.pageId, 'pageId') }),
    ...(sceneRevision === undefined ? {} : { sceneRevision }),
    ...(viewportRevision === undefined ? {} : { viewportRevision }),
    ...(inputSeq === undefined ? {} : { inputSeq }),
    ...(gestureSeq === undefined ? {} : { gestureSeq }),
    ...(scenarioStepSeq === undefined ? {} : { scenarioStepSeq }),
  };
}

function normalizeTriggerInput(
  input: TraceTriggerInput,
): Required<TraceTriggerInput> {
  const value = assertPlainRecord(input, 'trace trigger input');
  assertKnownKeys(value, TRIGGER_INPUT_KEYS, 'trace trigger input');
  if (value.source !== 'manual' && value.source !== 'automatic') {
    throw new TypeError('trigger source must be manual or automatic');
  }
  return {
    source: value.source,
    reason: requireCatalogKey(
      value.reason,
      TRACE_REASONS,
      'reason',
    ) as TraceReason,
    scopeId:
      value.scopeId === undefined
        ? INCIDENT_SCOPE_ID
        : decodeTraceScopeId(value.scopeId),
  };
}

function scopeKey(
  drop: Pick<TraceRingDroppedScope, 'priority' | 'scope'>,
): string {
  return `${drop.priority}\u0000${drop.scope}`;
}

export class CanvasTraceRecorder {
  readonly #producerId: TraceProducerId;
  readonly #initialProducerSeq: TraceProducerSeq;
  readonly #nowMonotonicMs: () => number;
  readonly #encodeRecord: (record: TraceRecordV2) => Uint8Array;
  readonly #lightMaxAgeMs: number;
  readonly #lightMaxBytes: number;

  #state: RecorderState = 'off';
  #sessionContext: TraceSessionContext | null = null;
  #recordingToken: symbol | null = null;
  #nextProducerSeq = 1;
  #capabilityRecord: TraceRecordV2 | null = null;
  #capabilityEncodedBytes = 0;
  #nextIncidentId = 1;
  #lightRing: BoundedTraceRing<StoredTraceRecord>;
  #incidentRing: BoundedTraceRing<StoredTraceRecord> | null = null;
  #incidentId: TraceIncidentId | null = null;
  #incidentStartedAtMs = 0;
  #deepUntilMs = 0;
  #lastAdmittedRecord: TraceRecordV2 | null = null;
  #completedIncidentRecords: readonly TraceRecordV2[] = [];
  #completedIncidentBytes = 0;
  readonly #observedDrops = new WeakMap<
    BoundedTraceRing<StoredTraceRecord>,
    Map<string, number>
  >();
  readonly #dropTotals: Partial<Record<TracePriority, number>> = {};
  readonly #dropTotalsByScope = new Map<string, TraceRingDroppedScope>();
  readonly #pendingDrops = new Map<string, TraceRingDroppedScope>();
  readonly #lossLedger = new LossLedger();

  constructor(options: CanvasTraceRecorderOptions) {
    this.#producerId = decodeTraceProducerId(options.producerId);
    this.#initialProducerSeq = decodeTraceProducerSeq(
      options.initialProducerSeq ?? 1,
    );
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

  /** Opaque session identity for async diagnostics; changes on every recording start. */
  recordingToken(): symbol | null {
    return this.#recordingToken;
  }

  mode(): RecorderState {
    this.#refreshMode();
    return this.#state;
  }

  startLight(context: TraceSessionContext): void {
    if (this.#state !== 'off')
      throw new Error('trace recorder is already active');
    const normalized = normalizeSessionContext(context);
    this.#resetSessionState();
    this.#sessionContext = normalized;
    this.#recordingToken = Symbol();
    this.#state = 'light';
    this.#reserveCapability();
  }

  record(input: TraceRecordInput): TraceRef | null {
    this.#refreshMode();
    if (this.#state === 'off') return null;
    const normalized = normalizeRecordInput(input);
    if (normalized.kind === 'trace-capabilities') {
      const capability = this.#capabilityRecord;
      return capability === null
        ? null
        : makeTraceRef(capability.producerId, capability.producerSeq);
    }
    this.#flushPendingDrops();
    return this.#admitPrepared(normalized);
  }

  recordCommitContext(input: TraceCommitContextInput): TraceRef | null {
    const value = assertPlainRecord(input, 'trace commit context input');
    assertKnownKeys(value, COMMIT_INPUT_KEYS, 'trace commit context input');
    return this.record({
      kind: 'trace-context',
      priority: 'correctness',
      scopeId: FRAME_COMMIT_SCOPE_ID,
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
      ...(input.facts === undefined ? {} : { facts: input.facts }),
    });
  }

  trigger(input: TraceTriggerInput): TraceIncidentId | null {
    this.#refreshMode();
    if (this.#state === 'off') return null;
    const normalized = normalizeTriggerInput(input);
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
    const ref = this.#admitPrepared({
      kind: 'incident-start',
      priority: 'correctness',
      scopeId: normalized.scopeId,
      action: 'signal',
      subject: 'profiler',
      reason: normalized.reason,
      payload: { kind: 'incident-trigger', source: normalized.source },
    });
    if (ref === null) {
      this.#incidentRing = null;
      this.#incidentId = null;
      this.#state = 'light';
      return null;
    }

    this.#nextIncidentId += 1;
    this.#lightRing = this.#newLightRing();
    return incidentId;
  }

  stop(): TraceRecorderDrain {
    this.#refreshMode();
    if (this.#state === 'off')
      return { records: [], health: this.snapshotHealth(), sessionStop: null };
    this.#flushPendingDrops();
    const retainedRecords =
      this.#state === 'deep'
        ? this.#records(this.#incidentRing)
        : [
            ...this.#completedIncidentRecords,
            ...this.#records(this.#lightRing),
          ];
    const health = this.snapshotHealth();
    const sessionStop = this.#makeSessionStop();
    const records = [
      ...(this.#capabilityRecord === null ? [] : [this.#capabilityRecord]),
      ...retainedRecords,
      sessionStop,
    ];
    this.#state = 'off';
    this.#sessionContext = null;
    this.#recordingToken = null;
    this.#lightRing.clear();
    this.#incidentRing?.clear();
    this.#incidentRing = null;
    this.#capabilityRecord = null;
    this.#capabilityEncodedBytes = 0;
    return { records, health, sessionStop };
  }

  snapshotHealth(): ProfilerHealthV2 {
    this.#refreshMode();
    this.#syncDrops(this.#lightRing);
    if (this.#incidentRing !== null) this.#syncDrops(this.#incidentRing);
    return {
      dropped: { ...this.#dropTotals },
      droppedByScope: [...this.#dropTotalsByScope.values()]
        .sort(
          (left, right) =>
            left.scope - right.scope ||
            PRIORITIES.indexOf(left.priority) -
              PRIORITIES.indexOf(right.priority),
        )
        .map((drop) => ({
          scopeId: decodeTraceScopeId(drop.scope),
          priority: drop.priority,
          count: drop.count,
        })),
      lightRetainedRecords:
        this.#lightRing.snapshot().records.length +
        Number(this.#capabilityRecord !== null),
      lightRetainedBytes:
        this.#lightRing.retainedBytes() + this.#capabilityEncodedBytes,
      incidentBytes:
        this.#incidentRing?.retainedBytes() ?? this.#completedIncidentBytes,
    };
  }

  snapshotSince(afterProducerSeq: number): TraceRecorderSnapshot {
    const cursor = validateCausalInteger(afterProducerSeq, 'afterProducerSeq');
    this.#refreshMode();
    const records = this.#readableRecords().filter(
      (record) => record.producerSeq > cursor,
    );
    const nextCursor = records.at(-1)?.producerSeq ?? cursor;
    const latest = this.#lastAdmittedRecord;
    return {
      cursor: nextCursor,
      records,
      latest:
        latest === null
          ? null
          : {
              ref: makeTraceRef(latest.producerId, latest.producerSeq),
              context: {
                ...(latest.sceneRevision === undefined
                  ? {}
                  : { sceneRevision: latest.sceneRevision }),
                ...(latest.viewportRevision === undefined
                  ? {}
                  : { viewportRevision: latest.viewportRevision }),
                ...(latest.inputSeq === undefined
                  ? {}
                  : { inputSeq: latest.inputSeq }),
                ...(latest.gestureSeq === undefined
                  ? {}
                  : { gestureSeq: latest.gestureSeq }),
                ...(latest.scenarioStepSeq === undefined
                  ? {}
                  : { scenarioStepSeq: latest.scenarioStepSeq }),
              },
            },
    };
  }

  #admitPrepared(input: PreparedTraceRecordInput): TraceRef | null {
    const session = this.#sessionContext;
    if (session === null || this.#state === 'off') return null;
    const ref = makeTraceRef(this.#producerId, this.#nextProducerSeq);
    const record = this.#buildRecord(input, ref);
    const encodedBytes = this.#encodeRecord(record).byteLength;
    const ring = this.#activeRing();
    const admitted = ring.push({
      record: { record, encodedBytes, dropScope: input.scopeId },
      priority: input.priority,
      encodedBytes,
      dropScope: input.scopeId,
    });
    this.#syncDrops(ring);
    if (!admitted) return null;
    this.#nextProducerSeq += 1;
    this.#lastAdmittedRecord = record;
    return ref;
  }

  #buildRecord(
    input: PreparedTraceRecordInput,
    ref: TraceRef,
  ): TraceRecordV2 {
    const session = this.#sessionContext;
    if (session === null || this.#state === 'off') {
      throw new Error('trace recorder is not active');
    }
    const mode: TraceMode = this.#state === 'deep' ? 'deep' : 'light';
    const envelope = {
      v: 2,
      priority: input.priority,
      mode,
      producerId: ref.producerId,
      producerSeq: ref.producerSeq,
      monotonicMs: this.#readNow(),
      sessionId: session.sessionId,
      scopeId: input.scopeId,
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
      payload: input.payload,
    } as const;
    if (input.kind === 'trace-capabilities') {
      if (
        input.sequenceBase === undefined ||
        input.recordKinds === undefined ||
        input.actions === undefined ||
        input.capabilitySubjects === undefined ||
        input.reasons === undefined
      ) {
        throw new Error('trace capability inventory is incomplete');
      }
      return {
        ...envelope,
        kind: input.kind,
        sequenceBase: input.sequenceBase,
        recordKinds: input.recordKinds,
        actions: input.actions,
        subjects: input.capabilitySubjects,
        reasons: input.reasons,
      };
    }
    if (input.kind === 'session-stop') {
      if (input.losses === undefined) {
        throw new Error('session stop loss inventory is missing');
      }
      return { ...envelope, kind: input.kind, losses: input.losses };
    }
    return {
      ...envelope,
      kind: input.kind,
      ...(input.subjects === undefined ? {} : { subjects: input.subjects }),
      ...(input.nodeSample === undefined
        ? {}
        : { nodeSample: input.nodeSample }),
    };
  }

  #reserveCapability(): void {
    const ref = makeTraceRef(this.#producerId, this.#nextProducerSeq);
    const record = this.#buildRecord(
      {
        kind: 'trace-capabilities',
        priority: 'health',
        scopeId: RECORDER_HEALTH_SCOPE_ID,
        action: 'signal',
        subject: 'session',
        reason: 'manual',
        payload: { kind: 'none' },
        sequenceBase: ref.producerSeq,
        recordKinds: CAPABILITY_RECORD_KINDS,
        actions: CAPABILITY_ACTIONS,
        capabilitySubjects: CAPABILITY_SUBJECTS,
        reasons: CAPABILITY_REASONS,
      },
      ref,
    );
    this.#capabilityEncodedBytes = this.#encodeRecord(record).byteLength;
    this.#capabilityRecord = record;
    this.#nextProducerSeq += 1;
    this.#lastAdmittedRecord = record;
  }

  #makeSessionStop(): TraceSessionStopV2 {
    const ref = makeTraceRef(this.#producerId, this.#nextProducerSeq);
    const record = this.#buildRecord(
      {
        kind: 'session-stop',
        priority: 'health',
        scopeId: RECORDER_HEALTH_SCOPE_ID,
        action: 'submit',
        subject: 'session',
        reason: 'manual',
        payload: { kind: 'none' },
        losses: this.#lossLedger.lossesForStop(),
      },
      ref,
    );
    if (record.kind !== 'session-stop') {
      throw new Error('session stop record discriminant was not preserved');
    }
    this.#nextProducerSeq += 1;
    return record;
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
    const drops = [...consumed.values()]
      .sort(
        (left, right) =>
          left.scope - right.scope ||
          PRIORITIES.indexOf(left.priority) -
            PRIORITIES.indexOf(right.priority),
      )
      .map((drop) => ({
        scopeId: decodeTraceScopeId(drop.scope),
        priority: drop.priority,
        count: drop.count,
      }));
    const admitted = this.#admitPrepared({
      kind: 'records-dropped',
      priority: 'health',
      scopeId: RECORDER_HEALTH_SCOPE_ID,
      action: 'drop',
      subject: 'profiler',
      reason: 'records-dropped',
      payload: { kind: 'records-dropped', drops },
    });
    if (admitted === null) return;
    this.#lossLedger.report(
      'ts-pending-queue',
      drops.reduce((total, drop) => total + drop.count, 0),
    );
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
      this.#lossLedger.record('ts-pending-queue', delta);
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

  #readableRecords(): readonly TraceRecordV2[] {
    const retained =
      this.#state === 'deep'
        ? this.#records(this.#incidentRing)
        : [
            ...this.#completedIncidentRecords,
            ...this.#records(this.#lightRing),
          ];
    return [
      ...(this.#capabilityRecord === null ? [] : [this.#capabilityRecord]),
      ...retained,
    ];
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
    this.#nextProducerSeq = this.#initialProducerSeq;
    this.#capabilityRecord = null;
    this.#capabilityEncodedBytes = 0;
    this.#nextIncidentId = 1;
    this.#lastAdmittedRecord = null;
    this.#lightRing = this.#newLightRing();
    this.#incidentRing = null;
    this.#incidentId = null;
    this.#completedIncidentRecords = [];
    this.#completedIncidentBytes = 0;
    for (const priority of PRIORITIES) delete this.#dropTotals[priority];
    this.#dropTotalsByScope.clear();
    this.#pendingDrops.clear();
    this.#lossLedger.clear();
  }

  #causalFields(
    session: TraceSessionContext,
    input: PreparedTraceRecordInput,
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
