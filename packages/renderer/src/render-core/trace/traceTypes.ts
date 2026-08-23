import type {
  TRACE_ACTIONS,
  TRACE_CONFIDENCE,
  TRACE_RECORD_KINDS,
  TRACE_REASONS,
  TRACE_SUBJECTS,
} from './generated/profilerTraceV2';

declare const traceProducerIdBrand: unique symbol;
declare const traceProducerSeqBrand: unique symbol;
declare const traceSiteIdBrand: unique symbol;
declare const traceIncidentIdBrand: unique symbol;

export type TraceProducerId = number & {
  readonly [traceProducerIdBrand]: true;
};
export type TraceProducerSeq = number & {
  readonly [traceProducerSeqBrand]: true;
};
export type TraceSiteId = number & { readonly [traceSiteIdBrand]: true };
export type TraceIncidentId = number & {
  readonly [traceIncidentIdBrand]: true;
};

export type TracePriority = 'performance' | 'correctness' | 'health';
export type TraceMode = 'light' | 'deep';
export type TraceRecordKind = keyof typeof TRACE_RECORD_KINDS;
export type TraceAction = keyof typeof TRACE_ACTIONS;
export type TraceSubject = keyof typeof TRACE_SUBJECTS;
export type TraceReason = keyof typeof TRACE_REASONS;
export type TraceConfidence = keyof typeof TRACE_CONFIDENCE;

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
  readonly key: string;
  readonly score: number;
  readonly nodeSample?: BoundedNodeSampleV2;
}

export interface TraceRecordV2 extends CausalEnvelope {
  readonly v: 2;
  readonly kind: TraceRecordKind;
  readonly priority: TracePriority;
  readonly mode: TraceMode;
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
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface TraceCapabilitiesV2 {
  readonly v: 2;
  readonly producerId: TraceProducerId;
  readonly recordKinds: readonly TraceRecordKind[];
  readonly actions: readonly TraceAction[];
  readonly subjects: readonly TraceSubject[];
  readonly reasons: readonly TraceReason[];
}

export interface TraceDroppedScopeV2 {
  readonly scope: string;
  readonly priority: TracePriority;
  readonly count: number;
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
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('trace ref must be an object');
  }
  const candidate = value as {
    readonly producerId?: unknown;
    readonly producerSeq?: unknown;
  };
  return makeTraceRef(
    decodeSafeNonNegativeInteger(candidate.producerId, 'producerId'),
    decodeSafeNonNegativeInteger(candidate.producerSeq, 'producerSeq'),
  );
}

export function validateCausalInteger(value: number, field: string): number {
  return decodeSafeNonNegativeInteger(value, field);
}
