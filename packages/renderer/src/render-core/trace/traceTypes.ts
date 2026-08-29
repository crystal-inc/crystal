import { TRACE_LOSS_SOURCES } from './generated/profilerTraceV2';
import type {
  TRACE_ACTIONS,
  TRACE_CLOCKS,
  TRACE_CONFIDENCE,
  TRACE_PROBES,
  TRACE_RECORD_KINDS,
  TRACE_REASONS,
  TRACE_SUBJECTS,
} from './generated/profilerTraceV2';

declare const traceProducerIdBrand: unique symbol;
declare const traceProbeIdBrand: unique symbol;
declare const traceClockIdBrand: unique symbol;
declare const traceLossSourceIdBrand: unique symbol;
declare const traceProducerSeqBrand: unique symbol;
declare const traceSiteIdBrand: unique symbol;
declare const traceIncidentIdBrand: unique symbol;
declare const traceMetricIdBrand: unique symbol;
declare const traceScopeIdBrand: unique symbol;
declare const traceSubjectSampleIdBrand: unique symbol;

export type TraceProducerId = number & {
  readonly [traceProducerIdBrand]: true;
};
export type TraceProbeId = number & { readonly [traceProbeIdBrand]: true };
export type TraceClockId = number & { readonly [traceClockIdBrand]: true };
export type TraceLossSourceId = number & {
  readonly [traceLossSourceIdBrand]: true;
};
export type TraceProducerSeq = number & {
  readonly [traceProducerSeqBrand]: true;
};
export type TraceSiteId = number & { readonly [traceSiteIdBrand]: true };
export type TraceIncidentId = number & {
  readonly [traceIncidentIdBrand]: true;
};
export type TraceMetricId = number & { readonly [traceMetricIdBrand]: true };
export type TraceScopeId = number & { readonly [traceScopeIdBrand]: true };
export type TraceSubjectSampleId = number & {
  readonly [traceSubjectSampleIdBrand]: true;
};

export type TracePriority = 'performance' | 'correctness' | 'health';
export type TraceMode = 'light' | 'deep';
export type TraceRecordKind = keyof typeof TRACE_RECORD_KINDS;
export type TraceAction = keyof typeof TRACE_ACTIONS;
export type TraceSubject = keyof typeof TRACE_SUBJECTS;
export type TraceReason = keyof typeof TRACE_REASONS;
export type TraceConfidence = keyof typeof TRACE_CONFIDENCE;
export type TraceLossSource = keyof typeof TRACE_LOSS_SOURCES;
export type TraceProbe = keyof typeof TRACE_PROBES;
export type TraceClock = keyof typeof TRACE_CLOCKS;

export interface TraceRef {
  readonly producerId: TraceProducerId;
  readonly producerSeq: TraceProducerSeq;
}

export interface CausalEnvelope {
  readonly sessionId: string;
  readonly producerId: TraceProducerId;
  readonly producerSeq: TraceProducerSeq;
  readonly monotonicMs: number;
  readonly incidentId?: TraceIncidentId;
  readonly causeRef?: TraceRef;
  readonly sceneId?: string;
  readonly pageId?: string;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
  readonly commitRef?: TraceRef;
  readonly nativeFrameId?: number;
}

export interface BoundedNodeSampleV2 {
  readonly ids: readonly string[];
  readonly total: number;
  readonly digest: string;
}

export interface TraceSubjectSampleV2 {
  readonly subjectId: TraceSubjectSampleId;
  readonly score: number;
  readonly nodeSample?: BoundedNodeSampleV2;
}

export type TraceMetricFactV2 =
  | {
      readonly kind: 'number';
      readonly metricId: TraceMetricId;
      readonly value: number;
    }
  | {
      readonly kind: 'boolean';
      readonly metricId: TraceMetricId;
      readonly value: boolean;
    }
  | {
      readonly kind: 'ref';
      readonly metricId: TraceMetricId;
      readonly value: TraceRef;
    };

export type TraceRecordPayloadV2 =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'metrics';
      readonly facts: readonly TraceMetricFactV2[];
    }
  | {
      readonly kind: 'incident-trigger';
      readonly source: 'manual' | 'automatic';
    }
  | {
      readonly kind: 'records-dropped';
      readonly drops: readonly TraceDroppedScopeV2[];
    };

export interface TraceRecordEnvelopeV2 extends CausalEnvelope {
  readonly v: 2;
  readonly priority: TracePriority;
  readonly mode: TraceMode;
  readonly siteId?: TraceSiteId;
  readonly scopeId: TraceScopeId;
  readonly action?: TraceAction;
  readonly subject?: TraceSubject;
  readonly reason?: TraceReason;
  readonly causeRef?: TraceRef;
  readonly sceneRevision?: number;
  readonly viewportRevision?: number;
  readonly inputSeq?: number;
  readonly gestureSeq?: number;
  readonly scenarioStepSeq?: number;
  readonly payload: TraceRecordPayloadV2;
}

export interface TraceCapabilitiesRecordV2 extends TraceRecordEnvelopeV2 {
  readonly kind: 'trace-capabilities';
  readonly sequenceBase: TraceProducerSeq;
  readonly recordKinds: readonly TraceRecordKind[];
  readonly actions: readonly TraceAction[];
  readonly subjects: readonly TraceSubject[];
  readonly reasons: readonly TraceReason[];
}

export interface TraceCausalRecordV2 extends TraceRecordEnvelopeV2 {
  readonly kind: Exclude<
    TraceRecordKind,
    'trace-capabilities' | 'session-stop'
  >;
  readonly subjects?: readonly TraceSubjectSampleV2[];
  readonly nodeSample?: BoundedNodeSampleV2;
}

export interface TraceCapabilitiesV2 {
  readonly v: 2;
  readonly producerId: TraceProducerId;
  readonly sequenceBase: TraceProducerSeq;
  readonly recordKinds: readonly TraceRecordKind[];
  readonly actions: readonly TraceAction[];
  readonly subjects: readonly TraceSubject[];
  readonly reasons: readonly TraceReason[];
}

export interface TraceDroppedScopeV2 {
  readonly scopeId: TraceScopeId;
  readonly priority: TracePriority;
  readonly count: number;
}

export interface TraceLossSummaryV2 {
  readonly source: TraceLossSource;
  readonly count: number;
  readonly reported: number;
}

export interface TraceSessionStopV2 extends TraceRecordEnvelopeV2 {
  readonly kind: 'session-stop';
  readonly losses: readonly TraceLossSummaryV2[];
}

export type TraceRecordV2 =
  | TraceCapabilitiesRecordV2
  | TraceCausalRecordV2
  | TraceSessionStopV2;

interface MutableLossLedgerEntry {
  occurred: number;
  reported: number;
  carriedToStop: number;
}

const TRACE_LOSS_SOURCE_KEYS = Object.keys(
  TRACE_LOSS_SOURCES,
) as readonly TraceLossSource[];

function addJsonSafeCounter(current: number, delta: number): number {
  const validated = decodeSafeNonNegativeInteger(delta, 'loss count');
  return Math.min(Number.MAX_SAFE_INTEGER, current + validated);
}

export class LossLedger {
  readonly #entries = new Map<TraceLossSource, MutableLossLedgerEntry>();

  record(source: TraceLossSource, count: number): void {
    const entry = this.#entry(source);
    entry.occurred = addJsonSafeCounter(entry.occurred, count);
  }

  report(source: TraceLossSource, count: number): void {
    const entry = this.#entry(source);
    entry.reported = Math.min(
      entry.occurred,
      addJsonSafeCounter(entry.reported, count),
    );
  }

  lossesForStop(): readonly TraceLossSummaryV2[] {
    const losses: TraceLossSummaryV2[] = [];
    for (const source of TRACE_LOSS_SOURCE_KEYS) {
      const entry = this.#entries.get(source);
      if (entry === undefined || entry.occurred === 0) continue;
      entry.carriedToStop = entry.occurred;
      losses.push({
        source,
        count: entry.carriedToStop,
        reported: Math.min(entry.reported, entry.carriedToStop),
      });
    }
    return losses;
  }

  clear(): void {
    this.#entries.clear();
  }

  #entry(source: TraceLossSource): MutableLossLedgerEntry {
    if (!Object.hasOwn(TRACE_LOSS_SOURCES, source)) {
      throw new TypeError('loss source must be a generated trace enum value');
    }
    let entry = this.#entries.get(source);
    if (entry === undefined) {
      entry = { occurred: 0, reported: 0, carriedToStop: 0 };
      this.#entries.set(source, entry);
    }
    return entry;
  }
}

export interface ProfilerHealthV2 {
  readonly dropped: Readonly<Partial<Record<TracePriority, number>>>;
  readonly droppedByScope: readonly TraceDroppedScopeV2[];
  readonly lightRetainedRecords: number;
  readonly lightRetainedBytes: number;
  readonly incidentBytes: number;
}

function decodeSafeNonNegativeInteger(value: unknown, field: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new TypeError(`${field} must be a finite safe non-negative integer`);
  }
  return value;
}

export function decodeTraceProducerId(value: unknown): TraceProducerId {
  return decodeSafeNonNegativeInteger(value, 'producerId') as TraceProducerId;
}

export function decodeTraceProducerSeq(value: unknown): TraceProducerSeq {
  return decodeSafeNonNegativeInteger(value, 'producerSeq') as TraceProducerSeq;
}

export function decodeTraceSiteId(value: unknown): TraceSiteId {
  return decodeSafeNonNegativeInteger(value, 'siteId') as TraceSiteId;
}

export function decodeTraceIncidentId(value: unknown): TraceIncidentId {
  return decodeSafeNonNegativeInteger(value, 'incidentId') as TraceIncidentId;
}

export function decodeTraceMetricId(value: unknown): TraceMetricId {
  return decodeSafeNonNegativeInteger(value, 'metricId') as TraceMetricId;
}

export function decodeTraceScopeId(value: unknown): TraceScopeId {
  return decodeSafeNonNegativeInteger(value, 'scopeId') as TraceScopeId;
}

export function decodeTraceSubjectSampleId(
  value: unknown,
): TraceSubjectSampleId {
  return decodeSafeNonNegativeInteger(
    value,
    'subjectId',
  ) as TraceSubjectSampleId;
}

export function makeTraceRef(
  producerId: number,
  producerSeq: number,
): TraceRef {
  return {
    producerId: decodeTraceProducerId(producerId),
    producerSeq: decodeTraceProducerSeq(producerSeq),
  };
}

export function decodeTraceRef(value: unknown): TraceRef {
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new TypeError('trace ref must be an ordinary plain object');
  }

  const ownKeys = Reflect.ownKeys(value);
  if (
    ownKeys.length !== 2 ||
    !ownKeys.includes('producerId') ||
    !ownKeys.includes('producerSeq')
  ) {
    throw new TypeError(
      'trace ref must contain exactly producerId and producerSeq',
    );
  }
  const producerId = Object.getOwnPropertyDescriptor(value, 'producerId');
  const producerSeq = Object.getOwnPropertyDescriptor(value, 'producerSeq');
  if (
    producerId === undefined ||
    producerSeq === undefined ||
    !producerId.enumerable ||
    !producerSeq.enumerable ||
    !('value' in producerId) ||
    !('value' in producerSeq)
  ) {
    throw new TypeError('trace ref fields must be enumerable data properties');
  }
  return makeTraceRef(
    decodeSafeNonNegativeInteger(producerId.value, 'producerId'),
    decodeSafeNonNegativeInteger(producerSeq.value, 'producerSeq'),
  );
}

export function validateCausalInteger(value: number, field: string): number {
  return decodeSafeNonNegativeInteger(value, field);
}
