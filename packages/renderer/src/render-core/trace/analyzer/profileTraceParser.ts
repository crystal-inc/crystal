import {
  TRACE_ACTIONS,
  TRACE_PRIORITIES,
  TRACE_RECORD_KINDS,
  TRACE_REASONS,
  TRACE_SITE_CATALOG,
  TRACE_SUBJECTS,
  TRACE_V2_BINARY_VERSION,
  TRACE_V2_LIMITS,
  type TraceSiteCatalogEntryV2,
} from '../generated/profilerTraceV2';

export const MAX_PROFILE_TRACE_LINE_BYTES = 32 * 1024 * 1024;

const KNOWN_V1_KINDS = new Set([
  'session-start',
  'react-commit',
  'render-frame',
  'records-dropped',
  'session-stop',
]);
const KNOWN_V2_PAYLOAD_KINDS = new Set([
  'none',
  'metrics',
  'incident-trigger',
  'records-dropped',
]);
const INITIAL_LINE_CAPACITY = 4096;

export interface ProfileTraceRef {
  readonly producerId: number;
  readonly producerSeq: number;
}

export type ParsedProfileTraceCategory =
  | 'v1-session'
  | 'v1-measurement'
  | 'v2-session'
  | 'v2-causal'
  | 'opaque-v2'
  | 'opaque-version';

export interface ParsedCausalRef {
  readonly field: 'causeRef' | 'causeRefs' | 'commitRef';
  readonly ref: ProfileTraceRef;
}

export interface ParsedProfileTraceRecord {
  readonly rawLine: string;
  readonly lineNumber: number;
  readonly value: Readonly<Record<string, unknown>>;
  readonly version: number;
  readonly category: ParsedProfileTraceCategory;
  readonly sessionId?: string;
  readonly producerRef?: ProfileTraceRef;
  readonly causalRefs: readonly ParsedCausalRef[];
  readonly nativeFrameId?: number;
  readonly siteId?: number;
  readonly site?: TraceSiteCatalogEntryV2 | null;
}

export type ProfileTraceIssueKind =
  | 'malformed-line'
  | 'invalid-record-shape'
  | 'invalid-capability-inventory'
  | 'invalid-capability-declaration'
  | 'invalid-version-declaration'
  | 'interrupted-session'
  | 'oversized-line'
  | 'unsupported-json-version'
  | 'unsupported-binary-version'
  | 'unknown-site-id'
  | 'sequence-gap'
  | 'sequence-duplicate'
  | 'sequence-regression'
  | 'capability-conflict'
  | 'broken-cause-ref';

export interface ProfileTraceParseIssue {
  readonly kind: ProfileTraceIssueKind;
  readonly lineNumber: number;
  readonly message: string;
  readonly sessionId?: string;
  readonly producerId?: number;
  readonly producerRef?: ProfileTraceRef;
  readonly targetRef?: ProfileTraceRef;
  readonly startProducerSeq?: number;
  readonly endProducerSeq?: number;
  readonly missingCount?: number;
  readonly sequenceGapKind?: 'proven-prefix' | 'interior';
  readonly observedVersion?: number;
  readonly siteId?: number;
}

export interface ProfileTraceGraphNode {
  readonly ref: ProfileTraceRef;
  readonly sessionId: string;
  readonly lineNumber: number;
}

export interface ProfileTraceGraphEdge {
  readonly from: ProfileTraceRef;
  readonly to: ProfileTraceRef;
  readonly sessionId: string;
  readonly lineNumber: number;
  readonly fields: readonly ParsedCausalRef['field'][];
  readonly resolved: boolean;
}

export interface ProfileTraceGraph {
  readonly nodes: readonly ProfileTraceGraphNode[];
  readonly edges: readonly ProfileTraceGraphEdge[];
}

export type ProfileTraceCapabilityState =
  | 'observed'
  | 'unsupported'
  | 'not-recorded'
  | 'dropped'
  | 'corrupt'
  | 'observed-zero';

export type ProfileTraceCapabilityDimension =
  | 'producer'
  | 'subject'
  | 'scope'
  | 'version'
  | 'site'
  | 'metric';

export interface ProfileTraceCapability {
  readonly key: string;
  readonly dimension: ProfileTraceCapabilityDimension;
  readonly state: ProfileTraceCapabilityState;
  readonly producerId?: number;
  readonly subject?: string;
  readonly scopeId?: number;
  readonly version?: number;
  readonly siteId?: number;
  readonly evidenceRefs: readonly ProfileTraceRef[];
  readonly evidenceLines: readonly number[];
}

export interface ProfileTraceParseResult {
  readonly records: readonly ParsedProfileTraceRecord[];
  readonly analysisRecords: readonly ParsedProfileTraceRecord[];
  readonly issues: readonly ProfileTraceParseIssue[];
  readonly graph: ProfileTraceGraph;
  readonly capabilities: readonly ProfileTraceCapability[];
}

interface ParsedLineCoordinates {
  readonly sessionId?: string;
  readonly producerRef?: ProfileTraceRef;
}

interface MutableCapability {
  key: string;
  dimension: ProfileTraceCapabilityDimension;
  state: ProfileTraceCapabilityState;
  producerId?: number;
  subject?: string;
  scopeId?: number;
  version?: number;
  siteId?: number;
  evidenceRefs: ProfileTraceRef[];
  evidenceLines: number[];
}

const CAPABILITY_PRECEDENCE: Readonly<
  Record<ProfileTraceCapabilityState, number>
> = {
  'not-recorded': 0,
  'observed-zero': 1,
  observed: 2,
  unsupported: 3,
  dropped: 4,
  corrupt: 5,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isKnownKey<T extends Readonly<Record<string, number>>>(
  catalog: T,
  value: unknown,
): value is keyof T & string {
  return typeof value === 'string' && Object.hasOwn(catalog, value);
}

function traceRef(value: unknown): ProfileTraceRef | null {
  if (
    !isObject(value) ||
    !isPositiveSafeInteger(value.producerId) ||
    !isPositiveSafeInteger(value.producerSeq)
  ) {
    return null;
  }
  return Object.freeze({
    producerId: value.producerId,
    producerSeq: value.producerSeq,
  });
}

function rawCoordinates(value: Record<string, unknown>): ParsedLineCoordinates {
  const sessionId = isNonEmptyString(value.sessionId)
    ? value.sessionId
    : undefined;
  const producerRef = traceRef(value);
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(producerRef === null ? {} : { producerRef }),
  };
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) {
    return value;
  }
  const pending: object[] = [value];
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (Object.isFrozen(current)) continue;
    for (const child of Object.values(current)) {
      if (
        typeof child === 'object' &&
        child !== null &&
        !Object.isFrozen(child)
      ) {
        pending.push(child);
      }
    }
    Object.freeze(current);
  }
  return value;
}

function validV1Shape(value: Record<string, unknown>): boolean {
  if (
    value.v !== 1 ||
    !KNOWN_V1_KINDS.has(String(value.kind)) ||
    !isNonEmptyString(value.sessionId) ||
    !isNonNegativeSafeInteger(value.seq)
  ) {
    return false;
  }
  switch (value.kind) {
    case 'session-start':
      return (
        isNonNegativeSafeInteger(value.startedAtUnixMs) &&
        isNonEmptyString(value.platform) &&
        isNonEmptyString(value.build)
      );
    case 'react-commit':
      return (
        isFiniteNumber(value.timestampMs) &&
        isNonEmptyString(value.boundaryId) &&
        (value.phase === 'mount' ||
          value.phase === 'update' ||
          value.phase === 'nested-update') &&
        isFiniteNumber(value.actualDurationMs) &&
        isFiniteNumber(value.baseDurationMs) &&
        isFiniteNumber(value.startTimeMs) &&
        isFiniteNumber(value.commitTimeMs)
      );
    case 'render-frame':
      return isFiniteNumber(value.timestampMs) && isObject(value.frame);
    case 'records-dropped':
      return (
        isFiniteNumber(value.timestampMs) &&
        value.source === 'pending-queue' &&
        isNonNegativeSafeInteger(value.count)
      );
    case 'session-stop':
      return (
        isNonNegativeSafeInteger(value.finishedAtUnixMs) &&
        isNonNegativeSafeInteger(value.reactCommitCount) &&
        isNonNegativeSafeInteger(value.renderFrameCount) &&
        isNonNegativeSafeInteger(value.droppedCount)
      );
    default:
      return false;
  }
}

function validCommonV2Identity(value: Record<string, unknown>): boolean {
  return (
    value.v === 2 &&
    isNonEmptyString(value.kind) &&
    isNonEmptyString(value.sessionId) &&
    isPositiveSafeInteger(value.producerId) &&
    isPositiveSafeInteger(value.producerSeq)
  );
}

function validV2SessionShape(value: Record<string, unknown>): boolean {
  if (!validCommonV2Identity(value) || !isNonNegativeSafeInteger(value.seq)) {
    return false;
  }
  if (value.kind === 'session-start') {
    return (
      isNonNegativeSafeInteger(value.startedAtUnixMs) &&
      isNonEmptyString(value.platform) &&
      isNonEmptyString(value.build)
    );
  }
  if (value.kind === 'session-stop') {
    return (
      isNonNegativeSafeInteger(value.finishedAtUnixMs) &&
      isNonNegativeSafeInteger(value.reactCommitCount) &&
      isNonNegativeSafeInteger(value.renderFrameCount) &&
      isNonNegativeSafeInteger(value.droppedCount) &&
      isObject(value.persistenceHealth) &&
      typeof value.persistenceHealth.degraded === 'boolean'
    );
  }
  return false;
}

function validMetricFact(value: unknown): boolean {
  if (!isObject(value) || !isNonNegativeSafeInteger(value.metricId))
    return false;
  if (value.kind === 'number') return isFiniteNumber(value.value);
  if (value.kind === 'boolean') return typeof value.value === 'boolean';
  if (value.kind === 'ref') return traceRef(value.value) !== null;
  return false;
}

function validKnownPayload(value: Record<string, unknown>): boolean {
  if (!isObject(value.payload) || !isNonEmptyString(value.payload.kind)) {
    return false;
  }
  switch (value.payload.kind) {
    case 'none':
      return true;
    case 'metrics':
      return (
        Array.isArray(value.payload.facts) &&
        value.payload.facts.every(validMetricFact)
      );
    case 'incident-trigger':
      return (
        value.payload.source === 'manual' ||
        value.payload.source === 'automatic'
      );
    case 'records-dropped':
      return (
        Array.isArray(value.payload.drops) &&
        value.payload.drops.every(
          (drop) =>
            isObject(drop) &&
            isPositiveSafeInteger(drop.scopeId) &&
            isKnownKey(TRACE_PRIORITIES, drop.priority) &&
            isPositiveSafeInteger(drop.count),
        )
      );
    default:
      return true;
  }
}

function decodedCausalRefs(
  value: Record<string, unknown>,
): readonly ParsedCausalRef[] | null {
  const decoded: ParsedCausalRef[] = [];
  if (value.causeRef !== undefined) {
    const ref = traceRef(value.causeRef);
    if (ref === null) return null;
    decoded.push(Object.freeze({ field: 'causeRef', ref }));
  }
  if (value.causeRefs !== undefined) {
    if (
      !Array.isArray(value.causeRefs) ||
      value.causeRefs.length > TRACE_V2_LIMITS.maxCauseRefs
    ) {
      return null;
    }
    for (const candidate of value.causeRefs) {
      const ref = traceRef(candidate);
      if (ref === null) return null;
      decoded.push(Object.freeze({ field: 'causeRefs', ref }));
    }
  }
  if (value.commitRef !== undefined) {
    const ref = traceRef(value.commitRef);
    if (ref === null) return null;
    decoded.push(Object.freeze({ field: 'commitRef', ref }));
  }
  return Object.freeze(decoded);
}

function validDecodedArrayCardinalities(
  value: Record<string, unknown>,
): boolean {
  if (
    value.causeRefs !== undefined &&
    (!Array.isArray(value.causeRefs) ||
      value.causeRefs.length > TRACE_V2_LIMITS.maxCauseRefs)
  ) {
    return false;
  }
  for (const field of ['subjects', 'samples'] as const) {
    if (field === 'subjects' && value.kind === 'trace-capabilities') continue;
    if (
      value[field] !== undefined &&
      (!Array.isArray(value[field]) ||
        value[field].length > TRACE_V2_LIMITS.maxSubjectSamples)
    ) {
      return false;
    }
  }
  return true;
}

function declaresCompleteInventory(
  value: Record<string, unknown>,
  field: 'recordKinds' | 'actions' | 'subjects' | 'reasons',
  catalog: Readonly<Record<string, number>>,
): boolean {
  const inventory = value[field];
  if (!Array.isArray(inventory)) return false;
  const generated = Object.keys(catalog);
  if (inventory.length !== generated.length) return false;
  const declared = new Set<string>();
  for (const entry of inventory) {
    if (!isKnownKey(catalog, entry) || declared.has(entry)) return false;
    declared.add(entry);
  }
  return true;
}

function declaresCompleteCompatibilityInventories(
  value: Record<string, unknown>,
): boolean {
  return (
    declaresCompleteInventory(value, 'recordKinds', TRACE_RECORD_KINDS) &&
    declaresCompleteInventory(value, 'actions', TRACE_ACTIONS) &&
    declaresCompleteInventory(value, 'subjects', TRACE_SUBJECTS) &&
    declaresCompleteInventory(value, 'reasons', TRACE_REASONS)
  );
}

function validOptionalDecodedV2Fields(value: Record<string, unknown>): boolean {
  if (
    value.incidentId !== undefined &&
    !isPositiveSafeInteger(value.incidentId)
  ) {
    return false;
  }
  if (
    value.nativeFrameId !== undefined &&
    !isNonNegativeSafeInteger(value.nativeFrameId)
  ) {
    return false;
  }
  if (value.siteId !== undefined && !isPositiveSafeInteger(value.siteId)) {
    return false;
  }
  for (const field of [
    'sceneRevision',
    'viewportRevision',
    'inputSeq',
    'gestureSeq',
    'scenarioStepSeq',
  ] as const) {
    if (value[field] !== undefined && !isNonNegativeSafeInteger(value[field])) {
      return false;
    }
  }
  return decodedCausalRefs(value) !== null;
}

function validCurrentV2Discriminants(value: Record<string, unknown>): boolean {
  return (
    (value.action === undefined || isKnownKey(TRACE_ACTIONS, value.action)) &&
    (value.subject === undefined ||
      isKnownKey(TRACE_SUBJECTS, value.subject)) &&
    (value.reason === undefined || isKnownKey(TRACE_REASONS, value.reason))
  );
}

function validV2CausalShape(value: Record<string, unknown>): boolean {
  return (
    validCommonV2Identity(value) &&
    validDecodedArrayCardinalities(value) &&
    isKnownKey(TRACE_PRIORITIES, value.priority) &&
    (value.mode === 'light' || value.mode === 'deep') &&
    isNonNegativeFiniteNumber(value.monotonicMs) &&
    isPositiveSafeInteger(value.scopeId) &&
    validKnownPayload(value) &&
    validOptionalDecodedV2Fields(value) &&
    validCurrentV2Discriminants(value)
  );
}

function isOpaqueV2Extension(value: Record<string, unknown>): boolean {
  if (!isKnownKey(TRACE_RECORD_KINDS, value.kind)) return true;
  return (
    isObject(value.payload) &&
    isNonEmptyString(value.payload.kind) &&
    !KNOWN_V2_PAYLOAD_KINDS.has(value.payload.kind)
  );
}

function validOpaqueV2Shape(value: Record<string, unknown>): boolean {
  return (
    validCommonV2Identity(value) &&
    validDecodedArrayCardinalities(value) &&
    validOptionalDecodedV2Fields(value)
  );
}

function freezeIssue(issue: ProfileTraceParseIssue): ProfileTraceParseIssue {
  return Object.freeze(issue);
}

function issueCoordinates(
  value: Record<string, unknown>,
): Pick<ProfileTraceParseIssue, 'sessionId' | 'producerRef'> {
  return rawCoordinates(value);
}

type BinaryVersionObservation =
  | {
      readonly location: 'record' | 'payload';
      readonly state: 'valid';
      readonly version: number;
    }
  | {
      readonly location: 'record' | 'payload';
      readonly state: 'corrupt';
    };

function binaryVersionObservations(
  value: Record<string, unknown>,
): readonly BinaryVersionObservation[] {
  const observations: BinaryVersionObservation[] = [];
  const observe = (
    location: BinaryVersionObservation['location'],
    owner: Record<string, unknown>,
  ): void => {
    if (!Object.hasOwn(owner, 'binaryVersion')) return;
    const version = owner.binaryVersion;
    observations.push(
      isNonNegativeSafeInteger(version)
        ? { location, state: 'valid', version }
        : { location, state: 'corrupt' },
    );
  };
  observe('record', value);
  if (isObject(value.payload)) observe('payload', value.payload);
  return observations;
}

function parsedRecord(
  rawLine: string,
  lineNumber: number,
  value: Record<string, unknown>,
  version: number,
  category: ParsedProfileTraceCategory,
): ParsedProfileTraceRecord {
  const coordinates = rawCoordinates(value);
  const causalRefs =
    category === 'v2-causal' || category === 'opaque-v2'
      ? (decodedCausalRefs(value) ?? Object.freeze([]))
      : Object.freeze([]);
  const nativeFrameId = isNonNegativeSafeInteger(value.nativeFrameId)
    ? value.nativeFrameId
    : undefined;
  const siteId = isPositiveSafeInteger(value.siteId) ? value.siteId : undefined;
  const site =
    siteId === undefined ? undefined : (TRACE_SITE_CATALOG.get(siteId) ?? null);
  return Object.freeze({
    rawLine,
    lineNumber,
    value: deepFreeze(value),
    version,
    category,
    ...coordinates,
    causalRefs,
    ...(nativeFrameId === undefined ? {} : { nativeFrameId }),
    ...(siteId === undefined ? {} : { siteId, site }),
  });
}

export class ProfileTraceStreamParser {
  private bytes = new Uint8Array(INITIAL_LINE_CAPACITY);
  private retained = 0;
  private oversized = false;
  private currentLine = 1;
  private complete = false;
  private readonly parsedRecords: ParsedProfileTraceRecord[] = [];
  private readonly parseIssues: ProfileTraceParseIssue[] = [];

  get retainedByteLength(): number {
    return this.retained;
  }

  push(chunk: Uint8Array | string): void {
    if (this.complete)
      throw new Error('profile trace parser is already finished');
    const input =
      typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk;
    for (const byte of input) {
      if (byte === 0x0a) {
        if (!this.oversized) this.processCompleteLine();
        this.retained = 0;
        this.oversized = false;
        this.currentLine += 1;
        continue;
      }
      if (this.oversized) continue;
      if (this.retained === MAX_PROFILE_TRACE_LINE_BYTES) {
        this.oversized = true;
        this.parseIssues.push(
          freezeIssue({
            kind: 'oversized-line',
            lineNumber: this.currentLine,
            message: `trace line exceeds ${MAX_PROFILE_TRACE_LINE_BYTES} bytes`,
          }),
        );
        continue;
      }
      this.ensureCapacity(this.retained + 1);
      this.bytes[this.retained] = byte;
      this.retained += 1;
    }
  }

  finish(): ProfileTraceParseResult {
    if (this.complete)
      throw new Error('profile trace parser is already finished');
    this.complete = true;
    if (this.oversized) {
      this.parseIssues.push(
        freezeIssue({
          kind: 'interrupted-session',
          lineNumber: this.currentLine,
          message: 'trace ended while skipping an oversized final line',
        }),
      );
    } else if (this.retained > 0) {
      this.processFinalLine();
    }

    const issues = [...this.parseIssues];
    validateProducerSequences(this.parsedRecords, issues);
    const graph = buildGraph(this.parsedRecords, issues);
    const analysisRecords = deduplicateNativeFrames(this.parsedRecords);
    const capabilities = buildCapabilities(this.parsedRecords, issues);
    return Object.freeze({
      records: Object.freeze([...this.parsedRecords]),
      analysisRecords,
      issues: Object.freeze(issues),
      graph,
      capabilities,
    });
  }

  private ensureCapacity(required: number): void {
    if (required <= this.bytes.length) return;
    const nextCapacity = Math.min(
      MAX_PROFILE_TRACE_LINE_BYTES,
      Math.max(required, this.bytes.length * 2),
    );
    const next = new Uint8Array(nextCapacity);
    next.set(this.bytes.subarray(0, this.retained));
    this.bytes = next;
  }

  private decodeRetained(): string | null {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(
        this.bytes.subarray(0, this.retained),
      );
    } catch {
      return null;
    }
  }

  private processCompleteLine(): void {
    const rawLine = this.decodeRetained();
    if (rawLine === null) {
      this.parseIssues.push(
        freezeIssue({
          kind: 'malformed-line',
          lineNumber: this.currentLine,
          message: 'trace line is not valid UTF-8',
        }),
      );
      return;
    }
    this.processJsonLine(rawLine, false);
  }

  private processFinalLine(): void {
    const rawLine = this.decodeRetained();
    if (rawLine === null) {
      this.parseIssues.push(
        freezeIssue({
          kind: 'interrupted-session',
          lineNumber: this.currentLine,
          message: 'trace ended with an incomplete UTF-8 sequence',
        }),
      );
      return;
    }
    this.processJsonLine(rawLine, true);
  }

  private processJsonLine(rawLine: string, final: boolean): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine) as unknown;
    } catch {
      this.parseIssues.push(
        freezeIssue({
          kind: final ? 'interrupted-session' : 'malformed-line',
          lineNumber: this.currentLine,
          message: final
            ? 'trace ended with an incomplete JSON value'
            : 'trace line is not valid JSON',
        }),
      );
      return;
    }
    if (!isObject(parsed)) {
      this.parseIssues.push(
        freezeIssue({
          kind: 'invalid-record-shape',
          lineNumber: this.currentLine,
          message: 'trace line must contain a JSON object',
        }),
      );
      return;
    }
    this.acceptParsedObject(rawLine, parsed);
  }

  private acceptParsedObject(
    rawLine: string,
    value: Record<string, unknown>,
  ): void {
    const coordinates = issueCoordinates(value);
    if (value.v === 1) {
      if (!validV1Shape(value)) {
        this.invalidShape(coordinates, 'invalid v1 profile record');
        return;
      }
      const category =
        value.kind === 'session-start' || value.kind === 'session-stop'
          ? 'v1-session'
          : 'v1-measurement';
      this.parsedRecords.push(
        parsedRecord(rawLine, this.currentLine, value, 1, category),
      );
      return;
    }
    if (value.v === 2) {
      if (
        value.kind === 'trace-capabilities' &&
        !declaresCompleteCompatibilityInventories(value)
      ) {
        this.parseIssues.push(
          freezeIssue({
            kind: 'invalid-capability-inventory',
            lineNumber: this.currentLine,
            message:
              'trace-capabilities must declare each generated compatibility inventory exactly once',
            ...coordinates,
          }),
        );
        return;
      }
      if (
        value.kind === 'trace-capabilities' &&
        !isPositiveSafeInteger(value.sequenceBase)
      ) {
        this.parseIssues.push(
          freezeIssue({
            kind: 'invalid-capability-declaration',
            lineNumber: this.currentLine,
            message: 'trace-capabilities has an invalid producer sequence base',
            ...coordinates,
          }),
        );
        return;
      }
      if (!validDecodedArrayCardinalities(value)) {
        this.invalidShape(coordinates, 'invalid v2 decoded array cardinality');
        return;
      }
      if (
        value.kind === 'session-start' ||
        (value.kind === 'session-stop' && value.seq !== undefined)
      ) {
        if (!validV2SessionShape(value)) {
          this.invalidShape(coordinates, 'invalid v2 session-writer record');
          return;
        }
        this.acceptV2Record(rawLine, value, 'v2-session');
        return;
      }
      const opaqueExtension = isOpaqueV2Extension(value);
      if (
        opaqueExtension
          ? !validOpaqueV2Shape(value)
          : !validV2CausalShape(value)
      ) {
        this.invalidShape(coordinates, 'invalid v2 causal record');
        return;
      }
      const category = opaqueExtension ? 'opaque-v2' : 'v2-causal';
      this.acceptV2Record(rawLine, value, category);
      return;
    }
    if (isNonNegativeSafeInteger(value.v)) {
      this.parseIssues.push(
        freezeIssue({
          kind: 'unsupported-json-version',
          lineNumber: this.currentLine,
          message: `unsupported JSON trace version ${value.v}`,
          observedVersion: value.v,
          ...coordinates,
        }),
      );
      this.parsedRecords.push(
        parsedRecord(
          rawLine,
          this.currentLine,
          value,
          value.v,
          'opaque-version',
        ),
      );
      return;
    }
    this.invalidShape(coordinates, 'trace record has no supported version');
  }

  private acceptV2Record(
    rawLine: string,
    value: Record<string, unknown>,
    category: 'v2-session' | 'v2-causal' | 'opaque-v2',
  ): void {
    for (const observation of binaryVersionObservations(value)) {
      if (observation.state === 'corrupt') {
        this.parseIssues.push(
          freezeIssue({
            kind: 'invalid-version-declaration',
            lineNumber: this.currentLine,
            message: `invalid ${observation.location} binary trace version`,
            ...issueCoordinates(value),
          }),
        );
      } else if (observation.version !== TRACE_V2_BINARY_VERSION) {
        this.parseIssues.push(
          freezeIssue({
            kind: 'unsupported-binary-version',
            lineNumber: this.currentLine,
            message: `unsupported binary trace version ${observation.version}`,
            observedVersion: observation.version,
            ...issueCoordinates(value),
          }),
        );
      }
    }
    if (
      isPositiveSafeInteger(value.siteId) &&
      !TRACE_SITE_CATALOG.has(value.siteId)
    ) {
      this.parseIssues.push(
        freezeIssue({
          kind: 'unknown-site-id',
          lineNumber: this.currentLine,
          message: `unknown generated trace site ID ${value.siteId}`,
          siteId: value.siteId,
          ...issueCoordinates(value),
        }),
      );
    }
    this.parsedRecords.push(
      parsedRecord(rawLine, this.currentLine, value, 2, category),
    );
  }

  private invalidShape(
    coordinates: ParsedLineCoordinates,
    message: string,
  ): void {
    this.parseIssues.push(
      freezeIssue({
        kind: 'invalid-record-shape',
        lineNumber: this.currentLine,
        message,
        ...coordinates,
      }),
    );
  }
}

function sequenceKey(record: ParsedProfileTraceRecord): string {
  return `${record.sessionId ?? ''}\u0000${record.producerRef!.producerId}`;
}

function validateProducerSequences(
  records: readonly ParsedProfileTraceRecord[],
  issues: ProfileTraceParseIssue[],
): void {
  const groups = new Map<string, ParsedProfileTraceRecord[]>();
  for (const record of records) {
    if (record.producerRef === undefined || record.sessionId === undefined)
      continue;
    const key = sequenceKey(record);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [record]);
    else group.push(record);
  }
  for (const group of groups.values()) {
    const advertisements = group.filter(
      (record) =>
        record.value.kind === 'trace-capabilities' &&
        isPositiveSafeInteger(record.value.sequenceBase),
    );
    const advertisedBases = new Set(
      advertisements.map((record) => record.value.sequenceBase as number),
    );
    if (advertisedBases.size > 1) {
      const firstBase = advertisements[0]!.value.sequenceBase;
      for (const conflict of advertisements.slice(1)) {
        if (conflict.value.sequenceBase === firstBase) continue;
        issues.push(
          freezeIssue({
            kind: 'capability-conflict',
            lineNumber: conflict.lineNumber,
            message: `conflicting producer sequence bases ${String(firstBase)} and ${String(conflict.value.sequenceBase)}`,
            sessionId: conflict.sessionId,
            producerId: conflict.producerRef!.producerId,
            producerRef: conflict.producerRef,
          }),
        );
      }
    }
    const advertisedBase =
      advertisedBases.size === 1 ? [...advertisedBases][0] : undefined;
    const firstBySequence = new Map<number, ParsedProfileTraceRecord>();
    for (const record of group) {
      const sequence = record.producerRef!.producerSeq;
      if (!firstBySequence.has(sequence)) firstBySequence.set(sequence, record);
    }
    const sorted = [...firstBySequence.keys()].sort(
      (left, right) => left - right,
    );
    for (let index = 0; index < sorted.length; index += 1) {
      const current = sorted[index]!;
      const previous =
        index === 0 ? (advertisedBase ?? current) - 1 : sorted[index - 1]!;
      if (current <= previous + 1) continue;
      const evidence = firstBySequence.get(current)!;
      issues.push(
        freezeIssue({
          kind: 'sequence-gap',
          lineNumber: evidence.lineNumber,
          message: `producer sequence gap ${previous + 1}-${current - 1}`,
          sessionId: evidence.sessionId,
          producerId: evidence.producerRef!.producerId,
          producerRef: evidence.producerRef,
          sequenceGapKind: index === 0 ? 'proven-prefix' : 'interior',
          startProducerSeq: previous + 1,
          endProducerSeq: current - 1,
          missingCount: current - previous - 1,
        }),
      );
    }
    const seen = new Set<number>();
    let previous: number | undefined;
    for (const record of group) {
      const sequence = record.producerRef!.producerSeq;
      if (seen.has(sequence)) {
        issues.push(
          freezeIssue({
            kind: 'sequence-duplicate',
            lineNumber: record.lineNumber,
            message: `duplicate producer sequence ${sequence}`,
            sessionId: record.sessionId,
            producerId: record.producerRef!.producerId,
            producerRef: record.producerRef,
          }),
        );
      }
      if (previous !== undefined && sequence < previous) {
        issues.push(
          freezeIssue({
            kind: 'sequence-regression',
            lineNumber: record.lineNumber,
            message: `producer sequence regressed from ${previous} to ${sequence}`,
            sessionId: record.sessionId,
            producerId: record.producerRef!.producerId,
            producerRef: record.producerRef,
          }),
        );
      }
      seen.add(sequence);
      previous = sequence;
    }
  }
}

function graphKey(sessionId: string, ref: ProfileTraceRef): string {
  return `${sessionId}\u0000${ref.producerId}\u0000${ref.producerSeq}`;
}

function buildGraph(
  records: readonly ParsedProfileTraceRecord[],
  issues: ProfileTraceParseIssue[],
): ProfileTraceGraph {
  const nodeKeys = new Set<string>();
  const nodes: ProfileTraceGraphNode[] = [];
  for (const record of records) {
    if (record.sessionId === undefined || record.producerRef === undefined)
      continue;
    const key = graphKey(record.sessionId, record.producerRef);
    if (nodeKeys.has(key)) continue;
    nodeKeys.add(key);
    nodes.push(
      Object.freeze({
        ref: record.producerRef,
        sessionId: record.sessionId,
        lineNumber: record.lineNumber,
      }),
    );
  }
  const edges: ProfileTraceGraphEdge[] = [];
  for (const record of records) {
    if (
      record.sessionId === undefined ||
      record.producerRef === undefined ||
      record.causalRefs.length === 0
    ) {
      continue;
    }
    const grouped = new Map<
      string,
      { ref: ProfileTraceRef; fields: ParsedCausalRef['field'][] }
    >();
    for (const causal of record.causalRefs) {
      const key = `${causal.ref.producerId}\u0000${causal.ref.producerSeq}`;
      const existing = grouped.get(key);
      if (existing === undefined) {
        grouped.set(key, { ref: causal.ref, fields: [causal.field] });
      } else if (!existing.fields.includes(causal.field)) {
        existing.fields.push(causal.field);
      }
    }
    for (const { ref, fields } of grouped.values()) {
      const resolved = nodeKeys.has(graphKey(record.sessionId, ref));
      edges.push(
        Object.freeze({
          from: record.producerRef,
          to: ref,
          sessionId: record.sessionId,
          lineNumber: record.lineNumber,
          fields: Object.freeze(fields),
          resolved,
        }),
      );
      if (!resolved) {
        issues.push(
          freezeIssue({
            kind: 'broken-cause-ref',
            lineNumber: record.lineNumber,
            message: `causal reference ${ref.producerId}:${ref.producerSeq} does not resolve`,
            sessionId: record.sessionId,
            producerId: record.producerRef.producerId,
            producerRef: record.producerRef,
            targetRef: ref,
          }),
        );
      }
    }
  }
  return Object.freeze({
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
  });
}

function deduplicateNativeFrames(
  records: readonly ParsedProfileTraceRecord[],
): readonly ParsedProfileTraceRecord[] {
  const frames = new Set<string>();
  const analysis: ParsedProfileTraceRecord[] = [];
  for (const record of records) {
    const knownFrame =
      record.category === 'v2-causal' &&
      record.value.kind === 'frame-summary' &&
      record.producerRef !== undefined &&
      record.nativeFrameId !== undefined &&
      record.nativeFrameId > 0;
    if (knownFrame) {
      const key = `${record.sessionId}\u0000${record.producerRef!.producerId}\u0000${record.nativeFrameId}`;
      if (frames.has(key)) continue;
      frames.add(key);
    }
    analysis.push(record);
  }
  return Object.freeze(analysis);
}

function addUniqueRef(target: ProfileTraceRef[], value: ProfileTraceRef): void {
  if (
    target.some(
      (candidate) =>
        candidate.producerId === value.producerId &&
        candidate.producerSeq === value.producerSeq,
    )
  ) {
    return;
  }
  target.push(value);
}

function addCapability(
  capabilities: Map<string, MutableCapability>,
  input: Omit<MutableCapability, 'evidenceRefs' | 'evidenceLines'> & {
    evidenceRef?: ProfileTraceRef;
    evidenceLine: number;
  },
): void {
  const existing = capabilities.get(input.key);
  if (existing === undefined) {
    capabilities.set(input.key, {
      key: input.key,
      dimension: input.dimension,
      state: input.state,
      ...(input.producerId === undefined
        ? {}
        : { producerId: input.producerId }),
      ...(input.subject === undefined ? {} : { subject: input.subject }),
      ...(input.scopeId === undefined ? {} : { scopeId: input.scopeId }),
      ...(input.version === undefined ? {} : { version: input.version }),
      ...(input.siteId === undefined ? {} : { siteId: input.siteId }),
      evidenceRefs: input.evidenceRef === undefined ? [] : [input.evidenceRef],
      evidenceLines:
        input.evidenceRef === undefined ? [input.evidenceLine] : [],
    });
    return;
  }
  if (
    CAPABILITY_PRECEDENCE[input.state] > CAPABILITY_PRECEDENCE[existing.state]
  ) {
    existing.state = input.state;
  }
  if (input.evidenceRef === undefined) {
    if (!existing.evidenceLines.includes(input.evidenceLine)) {
      existing.evidenceLines.push(input.evidenceLine);
    }
  } else {
    addUniqueRef(existing.evidenceRefs, input.evidenceRef);
  }
}

function recordCapabilityEvidence(
  capabilities: Map<string, MutableCapability>,
  record: ParsedProfileTraceRecord,
): void {
  const evidence = {
    evidenceRef: record.producerRef,
    evidenceLine: record.lineNumber,
  };
  addCapability(capabilities, {
    key: `json-version:${record.version}`,
    dimension: 'version',
    state: record.category === 'opaque-version' ? 'unsupported' : 'observed',
    version: record.version,
    ...evidence,
  });
  if (record.producerRef === undefined) return;
  const producerId = record.producerRef.producerId;
  if (record.value.kind === 'trace-capabilities') {
    addCapability(capabilities, {
      key: `producer:${producerId}:protocol`,
      dimension: 'producer',
      state: 'observed',
      producerId,
      ...evidence,
    });
  }
  const versionObservations = binaryVersionObservations(record.value);
  if (versionObservations.length === 0) {
    addCapability(capabilities, {
      key: `producer:${producerId}:binary-version`,
      dimension: 'version',
      state: 'not-recorded',
      producerId,
      ...evidence,
    });
  } else {
    for (const observation of versionObservations) {
      addCapability(capabilities, {
        key: `producer:${producerId}:binary-version`,
        dimension: 'version',
        state:
          observation.state === 'corrupt'
            ? 'corrupt'
            : observation.version === TRACE_V2_BINARY_VERSION
              ? 'observed'
              : 'unsupported',
        producerId,
        ...(observation.state === 'valid'
          ? { version: observation.version }
          : {}),
        ...evidence,
      });
    }
  }
  if (isNonEmptyString(record.value.subject)) {
    addCapability(capabilities, {
      key: `producer:${producerId}:subject:${record.value.subject}`,
      dimension: 'subject',
      state:
        record.value.reason === 'unsupported-capability'
          ? 'unsupported'
          : 'observed',
      producerId,
      subject: record.value.subject,
      ...evidence,
    });
  }
  if (isPositiveSafeInteger(record.value.scopeId)) {
    addCapability(capabilities, {
      key: `producer:${producerId}:scope:${record.value.scopeId}`,
      dimension: 'scope',
      state: record.value.kind === 'records-dropped' ? 'dropped' : 'observed',
      producerId,
      scopeId: record.value.scopeId,
      ...evidence,
    });
  }
  if (record.siteId !== undefined) {
    addCapability(capabilities, {
      key: `site:${record.siteId}`,
      dimension: 'site',
      state: record.site === null ? 'corrupt' : 'observed',
      siteId: record.siteId,
      producerId,
      ...evidence,
    });
  }
  if (
    isObject(record.value.payload) &&
    Array.isArray(record.value.payload.facts)
  ) {
    for (const fact of record.value.payload.facts) {
      if (
        !isObject(fact) ||
        fact.kind !== 'number' ||
        !isNonNegativeSafeInteger(fact.metricId) ||
        !isFiniteNumber(fact.value)
      ) {
        continue;
      }
      addCapability(capabilities, {
        key: `producer:${producerId}:metric:${fact.metricId}`,
        dimension: 'metric',
        state: fact.value === 0 ? 'observed-zero' : 'observed',
        producerId,
        ...evidence,
      });
    }
  }
  if (
    producerId === 3 &&
    record.value.kind === 'profiler-health' &&
    record.value.reason !== 'unsupported-capability'
  ) {
    for (const [field, label] of [
      ['count', 'sink-full-loss'],
      ['sampleTotal', 'sink-closed-loss'],
    ] as const) {
      const measured = record.value[field];
      addCapability(capabilities, {
        key: `producer:${producerId}:metric:${label}`,
        dimension: 'metric',
        state:
          measured === undefined
            ? 'not-recorded'
            : !isNonNegativeSafeInteger(measured)
              ? 'corrupt'
              : measured === 0
                ? 'observed-zero'
                : 'observed',
        producerId,
        ...evidence,
      });
    }
  }
  if (
    record.category === 'v2-session' &&
    record.value.kind === 'session-stop' &&
    isObject(record.value.persistenceHealth)
  ) {
    for (const field of [
      'acceptedBatches',
      'acceptedBytes',
      'rejectedBatches',
      'rejectedBytes',
    ] as const) {
      const measured = record.value.persistenceHealth[field];
      addCapability(capabilities, {
        key: `producer:${producerId}:persistence:${field}`,
        dimension: 'metric',
        state:
          measured === undefined
            ? 'not-recorded'
            : !isNonNegativeSafeInteger(measured)
              ? 'corrupt'
              : measured === 0
                ? 'observed-zero'
                : 'observed',
        producerId,
        ...evidence,
      });
    }
  }
  if (
    record.value.kind === 'records-dropped' &&
    isObject(record.value.payload) &&
    Array.isArray(record.value.payload.drops)
  ) {
    for (const drop of record.value.payload.drops) {
      if (!isObject(drop) || !isPositiveSafeInteger(drop.scopeId)) continue;
      addCapability(capabilities, {
        key: `producer:${producerId}:scope:${drop.scopeId}`,
        dimension: 'scope',
        state: 'dropped',
        producerId,
        scopeId: drop.scopeId,
        ...evidence,
      });
    }
  }
  if (
    Array.isArray(record.value.samples) &&
    record.value.reason === 'unsupported-capability'
  ) {
    for (const sample of record.value.samples) {
      if (!isObject(sample) || !isPositiveSafeInteger(sample.subjectId))
        continue;
      addCapability(capabilities, {
        key: `producer:${producerId}:subject-id:${sample.subjectId}`,
        dimension: 'subject',
        state: 'unsupported',
        producerId,
        subject: String(sample.subjectId),
        ...evidence,
      });
    }
  }
}

function buildCapabilities(
  records: readonly ParsedProfileTraceRecord[],
  issues: readonly ProfileTraceParseIssue[],
): readonly ProfileTraceCapability[] {
  const capabilities = new Map<string, MutableCapability>();
  for (const record of records) recordCapabilityEvidence(capabilities, record);
  for (const issue of issues) {
    if (
      issue.kind === 'unsupported-json-version' &&
      issue.observedVersion !== undefined
    ) {
      addCapability(capabilities, {
        key: `json-version:${issue.observedVersion}`,
        dimension: 'version',
        state: 'unsupported',
        version: issue.observedVersion,
        evidenceLine: issue.lineNumber,
        evidenceRef: issue.producerRef,
      });
    } else if (issue.kind === 'unknown-site-id' && issue.siteId !== undefined) {
      addCapability(capabilities, {
        key: `site:${issue.siteId}`,
        dimension: 'site',
        state: 'corrupt',
        siteId: issue.siteId,
        producerId: issue.producerId,
        evidenceLine: issue.lineNumber,
        evidenceRef: issue.producerRef,
      });
    } else if (
      issue.kind === 'malformed-line' ||
      issue.kind === 'invalid-record-shape' ||
      issue.kind === 'oversized-line' ||
      issue.kind === 'interrupted-session'
    ) {
      addCapability(capabilities, {
        key: `line:${issue.lineNumber}:record`,
        dimension: 'version',
        state: 'corrupt',
        producerId: issue.producerId,
        evidenceLine: issue.lineNumber,
        evidenceRef: issue.producerRef,
      });
    }
  }
  return Object.freeze(
    [...capabilities.values()]
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((capability) =>
        Object.freeze({
          ...capability,
          evidenceRefs: Object.freeze(capability.evidenceRefs),
          evidenceLines: Object.freeze(capability.evidenceLines),
        }),
      ),
  );
}

export function parseProfileTrace(
  input: Uint8Array | string,
): ProfileTraceParseResult {
  const parser = new ProfileTraceStreamParser();
  parser.push(input);
  return parser.finish();
}
