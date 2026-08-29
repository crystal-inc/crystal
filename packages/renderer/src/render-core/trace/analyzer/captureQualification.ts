import type {
  TraceClockId,
  TraceConfidence,
  TraceProbeId,
  TraceLossSource,
} from '../traceTypes';
import {
  TRACE_CLOCKS,
  TRACE_LOSS_SOURCES,
  TRACE_PROBES,
} from '../generated/profilerTraceV2';
import type { ProfileTraceParseResult } from './profileTraceParser';

export type CaptureQualificationStatus =
  | 'qualified'
  | 'disqualified'
  | 'incomplete';

export interface CaptureQualificationReason {
  readonly code: string;
  readonly severity: Exclude<CaptureQualificationStatus, 'qualified'>;
  readonly message: string;
  readonly evidenceLines: readonly number[];
}

export interface CaptureEnvironment {
  readonly buildMode: string | null;
  readonly buildIdentity: string | null;
  readonly gitIdentity: string | null;
  readonly platform: string | null;
  readonly os: string | null;
  readonly cpuClass: string | null;
  readonly gpuAdapter: string | null;
  readonly rendererBackend: string | null;
  readonly viewportDeviceWidth: number | null;
  readonly viewportDeviceHeight: number | null;
  readonly devicePixelRatio: number | null;
  readonly observedRefreshIntervalMs: number | null;
  readonly profilerMode: 'light' | 'deep' | null;
  readonly synchronizationSupported: boolean | null;
}

export type ProbeQualificationState =
  | 'supported'
  | 'unsupported'
  | 'unknown'
  | 'corrupt';

export interface ProbeQualification {
  readonly probeId: TraceProbeId;
  readonly state: ProbeQualificationState;
  readonly trusted: boolean;
  readonly enabled: boolean;
  readonly requiredForAbsoluteLatency: boolean;
}

export interface ClockQualification {
  readonly clockId: TraceClockId;
  readonly state: ProbeQualificationState;
  readonly trusted: boolean;
  readonly synchronized: boolean;
}

export interface QualifiedLossSource {
  readonly source: TraceLossSource;
  readonly count: number;
  readonly reported: number;
  readonly unreported: number;
}

export type CaptureStructuralGateId =
  | 'session-evidence'
  | 'trace-compatibility'
  | 'capability-declarations'
  | 'complete-records'
  | 'causal-references'
  | 'producer-sequences'
  | 'loss-inventory'
  | 'unreported-loss';

export interface CaptureStructuralGate {
  readonly passed: boolean;
  readonly recordCount: number;
  readonly analysisRecordCount: number;
  readonly unexplainedBrokenReferences: number;
  readonly interiorSequenceGaps: number;
  readonly provenPrefixGaps: number;
  readonly malformedRecords: number;
  readonly interruptedRecords: number;
  readonly otherStructuralIssues: number;
  readonly unreportedLossesBySource: Readonly<
    Record<TraceLossSource, number | null>
  >;
  readonly failedGates: readonly CaptureStructuralGateId[];
}

export interface CaptureQualification {
  readonly status: CaptureQualificationStatus;
  readonly absoluteLatencyEligible: boolean;
  readonly reasons: readonly CaptureQualificationReason[];
  readonly environment: CaptureEnvironment;
  readonly probes: ReadonlyMap<TraceProbeId, ProbeQualification>;
  readonly clocks: readonly ClockQualification[];
  readonly losses: readonly QualifiedLossSource[];
  readonly structuralGate: CaptureStructuralGate;
}

type QualificationSeverity = CaptureQualificationReason['severity'];

interface MutableReason {
  code: string;
  severity: QualificationSeverity;
  message: string;
  evidenceLines: number[];
}

const KNOWN_VALUE = /^(?!unknown$|unsupported$).+/i;
const GIT_IDENTITY = /^[0-9a-f]{7,64}$/i;
const REQUIRED_ABSOLUTE_PROBES = new Set<number>([
  TRACE_PROBES['ts-routing'],
  TRACE_PROBES['native-cpu'],
  TRACE_PROBES.queue,
  TRACE_PROBES.present,
  TRACE_PROBES['input-to-present'],
]);
const REQUIRED_ABSOLUTE_CLOCKS = new Set<number>([
  TRACE_CLOCKS['performance-now'],
  TRACE_CLOCKS['rust-instant'],
  TRACE_CLOCKS['display-present'],
]);
const TRACE_CORRUPTION_ISSUES = new Set([
  'malformed-line',
  'invalid-record-shape',
  'invalid-capability-inventory',
  'invalid-capability-declaration',
  'invalid-version-declaration',
  'interrupted-session',
  'oversized-line',
  'unknown-site-id',
  'capability-conflict',
]);
const TRACE_INCOMPLETE_ISSUES = new Set([
  'unsupported-json-version',
  'unsupported-binary-version',
  'sequence-gap',
  'sequence-duplicate',
  'sequence-regression',
  'broken-cause-ref',
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function knownString(value: unknown): string | null {
  return typeof value === 'string' && KNOWN_VALUE.test(value) ? value : null;
}

function positiveFinite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function safeCount(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0
    ? (value as number)
    : null;
}

function addReason(
  reasons: Map<string, MutableReason>,
  code: string,
  severity: QualificationSeverity,
  message: string,
  evidenceLine?: number,
): void {
  const existing = reasons.get(code);
  if (existing !== undefined) {
    if (severity === 'disqualified') existing.severity = severity;
    if (
      evidenceLine !== undefined &&
      !existing.evidenceLines.includes(evidenceLine)
    ) {
      existing.evidenceLines.push(evidenceLine);
    }
    return;
  }
  reasons.set(code, {
    code,
    severity,
    message,
    evidenceLines: evidenceLine === undefined ? [] : [evidenceLine],
  });
}

function unknownEnvironmentReason(
  reasons: Map<string, MutableReason>,
  code: string,
  label: string,
  lineNumber?: number,
): void {
  addReason(
    reasons,
    code,
    'incomplete',
    `${label} was explicitly unknown or not recorded.`,
    lineNumber,
  );
}

function captureEnvironment(
  start: Record<string, unknown> | undefined,
  reasons: Map<string, MutableReason>,
  lineNumber?: number,
): CaptureEnvironment {
  const qualification = isObject(start?.qualification)
    ? start.qualification
    : undefined;
  const viewport = isObject(qualification?.viewport)
    ? qualification.viewport
    : undefined;
  const host = isObject(qualification?.host) ? qualification.host : undefined;
  const environment: CaptureEnvironment = {
    buildMode: knownString(qualification?.buildMode),
    buildIdentity: knownString(qualification?.buildIdentity),
    gitIdentity: knownString(qualification?.gitIdentity),
    platform: knownString(start?.platform),
    os: knownString(host?.os),
    cpuClass: knownString(host?.cpuClass),
    gpuAdapter: knownString(host?.gpuAdapter),
    rendererBackend: knownString(host?.rendererBackend),
    viewportDeviceWidth: positiveFinite(viewport?.deviceWidth),
    viewportDeviceHeight: positiveFinite(viewport?.deviceHeight),
    devicePixelRatio: positiveFinite(viewport?.devicePixelRatio),
    observedRefreshIntervalMs: positiveFinite(
      viewport?.observedRefreshIntervalMs,
    ),
    profilerMode:
      qualification?.profilerMode === 'light' ||
      qualification?.profilerMode === 'deep'
        ? qualification.profilerMode
        : null,
    synchronizationSupported:
      qualification?.synchronizationSupported === true ||
      qualification?.synchronizationSupported === false
        ? qualification.synchronizationSupported
        : null,
  };

  for (const [field, code, label] of [
    ['buildIdentity', 'build.identity-unknown', 'Build identity'],
    ['gitIdentity', 'build.git-identity-unknown', 'Git identity'],
    ['platform', 'environment.platform-unknown', 'Platform'],
    ['os', 'environment.os-unknown', 'Operating system'],
    ['cpuClass', 'environment.cpu-class-unknown', 'CPU class'],
    ['gpuAdapter', 'environment.gpu-adapter-unknown', 'GPU adapter'],
    [
      'rendererBackend',
      'environment.renderer-backend-unknown',
      'Renderer backend',
    ],
    [
      'viewportDeviceWidth',
      'environment.viewport-width-unknown',
      'Viewport device width',
    ],
    [
      'viewportDeviceHeight',
      'environment.viewport-height-unknown',
      'Viewport device height',
    ],
    ['devicePixelRatio', 'environment.dpr-unknown', 'Device pixel ratio'],
    [
      'observedRefreshIntervalMs',
      'environment.refresh-unknown',
      'Observed refresh interval',
    ],
    ['profilerMode', 'profiler.mode-unknown', 'Profiler mode'],
    [
      'synchronizationSupported',
      'clock.synchronization-unknown',
      'Clock synchronization support',
    ],
  ] as const) {
    if (environment[field] === null) {
      unknownEnvironmentReason(reasons, code, label, lineNumber);
    }
  }

  if (environment.buildMode === null) {
    unknownEnvironmentReason(
      reasons,
      'build.mode-unknown',
      'Build mode',
      lineNumber,
    );
  } else if (environment.buildMode !== 'production') {
    addReason(
      reasons,
      'build.debug-mode',
      'disqualified',
      `Build mode ${environment.buildMode} is not eligible for absolute latency.`,
      lineNumber,
    );
  }
  if (
    environment.gitIdentity !== null &&
    !GIT_IDENTITY.test(environment.gitIdentity)
  ) {
    addReason(
      reasons,
      'build.identity-corrupt',
      'disqualified',
      'Git identity is not a valid immutable commit identity.',
      lineNumber,
    );
  }
  if (environment.synchronizationSupported === false) {
    addReason(
      reasons,
      'clock.synchronization-unsupported',
      'disqualified',
      'The host explicitly does not support the clock synchronization required for absolute latency.',
      lineNumber,
    );
  }
  return Object.freeze(environment);
}

function probeQualifications(
  qualification: Record<string, unknown> | undefined,
  reasons: Map<string, MutableReason>,
  lineNumber?: number,
): {
  readonly values: ReadonlyMap<TraceProbeId, ProbeQualification>;
  readonly declarationsCorrupt: boolean;
} {
  let declarationsCorrupt = false;
  const enabled = new Set<number>();
  if (qualification?.enabledProbes !== undefined) {
    if (!Array.isArray(qualification.enabledProbes)) {
      declarationsCorrupt = true;
    } else {
      for (const probeId of qualification.enabledProbes) {
        if (
          !Object.values(TRACE_PROBES).includes(probeId as never) ||
          enabled.has(probeId as number)
        ) {
          declarationsCorrupt = true;
          continue;
        }
        enabled.add(probeId as number);
      }
    }
  }
  const advertised = new Map<number, ProbeQualification>();
  if (
    qualification?.probes !== undefined &&
    !Array.isArray(qualification.probes)
  ) {
    declarationsCorrupt = true;
  } else if (Array.isArray(qualification?.probes)) {
    for (const raw of qualification.probes) {
      if (!isObject(raw)) {
        declarationsCorrupt = true;
        continue;
      }
      const probeId = raw.probeId;
      if (!Object.values(TRACE_PROBES).includes(probeId as never)) {
        declarationsCorrupt = true;
        continue;
      }
      const required = REQUIRED_ABSOLUTE_PROBES.has(probeId as number);
      const state: ProbeQualificationState =
        raw.state === 'supported' ||
        raw.state === 'unsupported' ||
        raw.state === 'unknown'
          ? raw.state
          : 'corrupt';
      if (state === 'corrupt' || typeof raw.trusted !== 'boolean') {
        declarationsCorrupt = true;
      }
      const candidate = Object.freeze({
        probeId: probeId as TraceProbeId,
        state,
        trusted: raw.trusted === true,
        enabled: enabled.has(probeId as number),
        requiredForAbsoluteLatency: required,
      });
      const previous = advertised.get(probeId as number);
      if (
        previous !== undefined &&
        (previous.state !== candidate.state ||
          previous.trusted !== candidate.trusted)
      ) {
        declarationsCorrupt = true;
        advertised.set(
          probeId as number,
          Object.freeze({ ...candidate, state: 'corrupt', trusted: false }),
        );
      } else {
        advertised.set(probeId as number, candidate);
      }
    }
  }
  const result = new Map<TraceProbeId, ProbeQualification>();
  for (const probeId of Object.values(TRACE_PROBES)) {
    const required = REQUIRED_ABSOLUTE_PROBES.has(probeId);
    const probe =
      advertised.get(probeId) ??
      Object.freeze({
        probeId: probeId as TraceProbeId,
        state: 'unknown' as const,
        trusted: false,
        enabled: enabled.has(probeId),
        requiredForAbsoluteLatency: required,
      });
    result.set(probeId as TraceProbeId, probe);
    if (probe.state === 'corrupt') {
      addReason(
        reasons,
        'probe.corrupt',
        'disqualified',
        'Probe capability records conflict or are malformed.',
        lineNumber,
      );
    } else if (probe.state === 'unknown') {
      addReason(
        reasons,
        'probe.unknown',
        'incomplete',
        'A probe capability was not explicitly declared.',
        lineNumber,
      );
    } else if (probe.state === 'unsupported') {
      addReason(
        reasons,
        required ? 'probe.required-unsupported' : 'probe.unsupported',
        required ? 'disqualified' : 'incomplete',
        required
          ? 'A probe required for absolute latency is explicitly unsupported.'
          : 'An optional probe is explicitly unsupported.',
        lineNumber,
      );
    } else if (!probe.trusted) {
      addReason(
        reasons,
        required ? 'probe.required-untrusted' : 'probe.untrusted',
        required ? 'disqualified' : 'incomplete',
        'A supported probe is not explicitly trusted.',
        lineNumber,
      );
    } else if (required && !probe.enabled) {
      addReason(
        reasons,
        'probe.required-disabled',
        'incomplete',
        'A required probe was supported but not enabled for this capture.',
        lineNumber,
      );
    }
  }
  if (declarationsCorrupt) {
    addReason(
      reasons,
      'probe.corrupt',
      'disqualified',
      'Probe capability records conflict or are malformed.',
      lineNumber,
    );
  }
  return Object.freeze({
    values: result,
    declarationsCorrupt,
  });
}

function clockQualifications(
  qualification: Record<string, unknown> | undefined,
  reasons: Map<string, MutableReason>,
  lineNumber?: number,
): {
  readonly values: readonly ClockQualification[];
  readonly declarationsCorrupt: boolean;
} {
  let declarationsCorrupt = false;
  const advertised = new Map<number, ClockQualification>();
  if (
    qualification?.clocks !== undefined &&
    !Array.isArray(qualification.clocks)
  ) {
    declarationsCorrupt = true;
  } else if (Array.isArray(qualification?.clocks)) {
    for (const raw of qualification.clocks) {
      if (!isObject(raw)) {
        declarationsCorrupt = true;
        continue;
      }
      const clockId = raw.clockId;
      if (!Object.values(TRACE_CLOCKS).includes(clockId as never)) {
        declarationsCorrupt = true;
        continue;
      }
      const state: ProbeQualificationState =
        raw.state === 'supported' ||
        raw.state === 'unsupported' ||
        raw.state === 'unknown'
          ? raw.state
          : 'corrupt';
      if (
        state === 'corrupt' ||
        typeof raw.trusted !== 'boolean' ||
        typeof raw.synchronized !== 'boolean'
      ) {
        declarationsCorrupt = true;
      }
      const candidate = Object.freeze({
        clockId: clockId as TraceClockId,
        state,
        trusted: raw.trusted === true,
        synchronized: raw.synchronized === true,
      });
      const previous = advertised.get(clockId as number);
      const conflicts =
        previous !== undefined &&
        (previous.state !== candidate.state ||
          previous.trusted !== candidate.trusted ||
          previous.synchronized !== candidate.synchronized);
      if (conflicts) declarationsCorrupt = true;
      advertised.set(
        clockId as number,
        conflicts
          ? Object.freeze({ ...candidate, state: 'corrupt', trusted: false })
          : candidate,
      );
    }
  }
  const clocks: ClockQualification[] = [];
  for (const clockId of Object.values(TRACE_CLOCKS)) {
    const required = REQUIRED_ABSOLUTE_CLOCKS.has(clockId);
    const clock =
      advertised.get(clockId) ??
      Object.freeze({
        clockId: clockId as TraceClockId,
        state: 'unknown' as const,
        trusted: false,
        synchronized: false,
      });
    clocks.push(clock);
    if (clock.state === 'corrupt') {
      addReason(
        reasons,
        'clock.corrupt',
        'disqualified',
        'Clock capability records conflict or are malformed.',
        lineNumber,
      );
    } else if (clock.state === 'unknown') {
      addReason(
        reasons,
        'clock.unknown',
        'incomplete',
        'A clock capability was not explicitly declared.',
        lineNumber,
      );
    } else if (clock.state === 'unsupported') {
      addReason(
        reasons,
        required ? 'clock.required-unsupported' : 'clock.unsupported',
        required ? 'disqualified' : 'incomplete',
        'A clock source is explicitly unsupported.',
        lineNumber,
      );
    } else if (!clock.trusted || (required && !clock.synchronized)) {
      addReason(
        reasons,
        'clock.untrusted',
        'disqualified',
        'A required clock is not explicitly trusted and synchronized.',
        lineNumber,
      );
    }
  }
  if (declarationsCorrupt) {
    addReason(
      reasons,
      'clock.corrupt',
      'disqualified',
      'Clock capability records conflict or are malformed.',
      lineNumber,
    );
  }
  return Object.freeze({
    values: Object.freeze(clocks),
    declarationsCorrupt,
  });
}

interface QualifiedLossesResult {
  readonly values: readonly QualifiedLossSource[];
  readonly inventoryValid: boolean;
  readonly hasUnreported: boolean;
}

function qualifiedLosses(
  result: ProfileTraceParseResult,
  reasons: Map<string, MutableReason>,
  sessionId: string | undefined,
): QualifiedLossesResult {
  const bySource = new Map<TraceLossSource, QualifiedLossSource>();
  let terminalInventoryCount = 0;
  let inventoryValid = true;
  let hasUnreported = false;
  for (const record of result.analysisRecords) {
    if (
      record.sessionId !== sessionId ||
      record.value.kind !== 'session-stop' ||
      !Array.isArray(record.value.losses)
    )
      continue;
    terminalInventoryCount += 1;
    if (terminalInventoryCount > 1) {
      inventoryValid = false;
      addReason(
        reasons,
        'loss.corrupt',
        'disqualified',
        'The capture contains duplicate terminal loss inventories.',
        record.lineNumber,
      );
    }
    for (const raw of record.value.losses) {
      if (
        !isObject(raw) ||
        typeof raw.source !== 'string' ||
        !Object.hasOwn(TRACE_LOSS_SOURCES, raw.source)
      ) {
        inventoryValid = false;
        addReason(
          reasons,
          'loss.corrupt',
          'disqualified',
          'Terminal loss inventory contains an unknown source.',
          record.lineNumber,
        );
        continue;
      }
      const count = safeCount(raw.count);
      const reported = safeCount(raw.reported);
      if (count === null || reported === null || reported > count) {
        inventoryValid = false;
        addReason(
          reasons,
          'loss.corrupt',
          'disqualified',
          'Terminal loss counters are not valid JSON-safe totals.',
          record.lineNumber,
        );
        continue;
      }
      const source = raw.source as TraceLossSource;
      if (bySource.has(source)) {
        inventoryValid = false;
        addReason(
          reasons,
          'loss.corrupt',
          'disqualified',
          'A terminal loss source was reported more than once.',
          record.lineNumber,
        );
        continue;
      }
      const next = Object.freeze({
        source,
        count,
        reported,
        unreported: count - reported,
      });
      bySource.set(source, next);
      if (count > 0) {
        addReason(
          reasons,
          'loss.recorded',
          'incomplete',
          'The capture records evidence loss in at least one source.',
          record.lineNumber,
        );
      }
      if (count > reported) {
        hasUnreported = true;
        addReason(
          reasons,
          'loss.unreported',
          'incomplete',
          'A loss source could not report every lost record before session stop.',
          record.lineNumber,
        );
      }
    }
  }
  if (terminalInventoryCount === 0) {
    inventoryValid = false;
    addReason(
      reasons,
      'loss.inventory-missing',
      'incomplete',
      'No terminal per-source loss inventory was captured.',
    );
  } else {
    const missingSources = (
      Object.keys(TRACE_LOSS_SOURCES) as TraceLossSource[]
    ).filter((source) => !bySource.has(source));
    if (missingSources.length > 0) {
      inventoryValid = false;
      addReason(
        reasons,
        'loss.source-missing',
        'incomplete',
        `Terminal loss inventory omitted ${missingSources.join(', ')}.`,
      );
    }
  }
  return Object.freeze({
    values: Object.freeze(
      (Object.keys(TRACE_LOSS_SOURCES) as TraceLossSource[]).flatMap(
        (source) => {
          const loss = bySource.get(source);
          return loss === undefined ? [] : [Object.freeze(loss)];
        },
      ),
    ),
    inventoryValid,
    hasUnreported,
  });
}

function captureStructuralGate(
  result: ProfileTraceParseResult,
  sessionId: string | undefined,
  sessionEvidenceValid: boolean,
  capabilityDeclarationsValid: boolean,
  losses: QualifiedLossesResult,
): CaptureStructuralGate {
  const relevantIssues = result.issues.filter(
    (issue) =>
      sessionId === undefined ||
      issue.sessionId === undefined ||
      issue.sessionId === sessionId,
  );
  const count = (
    ...kinds: readonly (typeof relevantIssues)[number]['kind'][]
  ) => relevantIssues.filter((issue) => kinds.includes(issue.kind)).length;
  const unexplainedBrokenReferences = count('broken-cause-ref');
  const provenPrefixGaps = relevantIssues.filter(
    (issue) =>
      issue.kind === 'sequence-gap' &&
      issue.sequenceGapKind === 'proven-prefix',
  ).length;
  const interiorSequenceGaps = relevantIssues.filter(
    (issue) =>
      issue.kind === 'sequence-gap' && issue.sequenceGapKind === 'interior',
  ).length;
  const unclassifiedSequenceGaps =
    count('sequence-gap') - provenPrefixGaps - interiorSequenceGaps;
  const otherSequenceIssues = count(
    'sequence-duplicate',
    'sequence-regression',
    'capability-conflict',
  );
  const compatibilityIssues = count(
    'invalid-capability-inventory',
    'invalid-capability-declaration',
    'invalid-version-declaration',
    'unsupported-json-version',
    'unsupported-binary-version',
    'unknown-site-id',
  );
  const malformedRecords = count(
    'malformed-line',
    'invalid-record-shape',
    'oversized-line',
  );
  const interruptedRecords = count('interrupted-session');
  const bySource = new Map(losses.values.map((loss) => [loss.source, loss]));
  const unreportedLossesBySource = Object.freeze(
    Object.fromEntries(
      (Object.keys(TRACE_LOSS_SOURCES) as TraceLossSource[]).map((source) => [
        source,
        bySource.get(source)?.unreported ?? null,
      ]),
    ) as Record<TraceLossSource, number | null>,
  );
  const failedGates: CaptureStructuralGateId[] = [];
  if (!sessionEvidenceValid) failedGates.push('session-evidence');
  if (compatibilityIssues > 0) failedGates.push('trace-compatibility');
  if (!capabilityDeclarationsValid) {
    failedGates.push('capability-declarations');
  }
  if (malformedRecords + interruptedRecords > 0) {
    failedGates.push('complete-records');
  }
  if (unexplainedBrokenReferences > 0) {
    failedGates.push('causal-references');
  }
  if (
    provenPrefixGaps +
      interiorSequenceGaps +
      unclassifiedSequenceGaps +
      otherSequenceIssues >
    0
  ) {
    failedGates.push('producer-sequences');
  }
  if (!losses.inventoryValid) failedGates.push('loss-inventory');
  if (losses.hasUnreported) failedGates.push('unreported-loss');
  return Object.freeze({
    passed: failedGates.length === 0,
    recordCount: result.records.length,
    analysisRecordCount: result.analysisRecords.length,
    unexplainedBrokenReferences,
    interiorSequenceGaps,
    provenPrefixGaps,
    malformedRecords,
    interruptedRecords,
    otherStructuralIssues:
      compatibilityIssues + otherSequenceIssues + unclassifiedSequenceGaps,
    unreportedLossesBySource,
    failedGates: Object.freeze(failedGates),
  });
}

export function qualifyCapture(
  result: ProfileTraceParseResult,
): CaptureQualification {
  const reasons = new Map<string, MutableReason>();
  const starts = result.analysisRecords.filter(
    (record) =>
      record.category === 'v2-session' && record.value.kind === 'session-start',
  );
  const start = starts[0];
  for (const issue of result.issues) {
    if (
      start !== undefined &&
      issue.sessionId !== undefined &&
      issue.sessionId !== start.sessionId
    ) {
      continue;
    }
    if (TRACE_CORRUPTION_ISSUES.has(issue.kind)) {
      addReason(
        reasons,
        'trace.corrupt',
        'disqualified',
        'The trace contains malformed, conflicting, or interrupted evidence.',
        issue.lineNumber,
      );
    } else if (TRACE_INCOMPLETE_ISSUES.has(issue.kind)) {
      addReason(
        reasons,
        'trace.incomplete',
        'incomplete',
        'The trace contains missing or unresolved evidence.',
        issue.lineNumber,
      );
    }
  }
  if (starts.length !== 1) {
    addReason(
      reasons,
      starts.length === 0 ? 'session.start-missing' : 'session.start-conflict',
      starts.length === 0 ? 'incomplete' : 'disqualified',
      starts.length === 0
        ? 'No v2 session-start qualification record was captured.'
        : 'Multiple v2 session-start qualification records conflict.',
    );
  }
  const rawQualification = isObject(start?.value.qualification)
    ? start.value.qualification
    : undefined;
  if (rawQualification === undefined) {
    addReason(
      reasons,
      'session.qualification-missing',
      'incomplete',
      'The v2 session-start has no explicit qualification object.',
      start?.lineNumber,
    );
  }
  const capabilityRecords = result.analysisRecords.filter(
    (record) =>
      record.value.kind === 'trace-capabilities' &&
      record.sessionId === start?.sessionId,
  );
  const mergedQualification: Record<string, unknown> | undefined =
    rawQualification === undefined
      ? undefined
      : {
          ...rawQualification,
          probes: [
            ...(Array.isArray(rawQualification.probes)
              ? rawQualification.probes
              : []),
            ...capabilityRecords.flatMap((record) =>
              Array.isArray(record.value.probes) ? record.value.probes : [],
            ),
          ],
          clocks: [
            ...(Array.isArray(rawQualification.clocks)
              ? rawQualification.clocks
              : []),
            ...capabilityRecords.flatMap((record) =>
              Array.isArray(record.value.clocks) ? record.value.clocks : [],
            ),
          ],
        };
  const environment = captureEnvironment(
    start?.value,
    reasons,
    start?.lineNumber,
  );
  const probeResult = probeQualifications(
    mergedQualification,
    reasons,
    start?.lineNumber,
  );
  const clockResult = clockQualifications(
    mergedQualification,
    reasons,
    start?.lineNumber,
  );
  const lossResult = qualifiedLosses(result, reasons, start?.sessionId);
  const structuralGate = captureStructuralGate(
    result,
    start?.sessionId,
    starts.length === 1 && rawQualification !== undefined,
    !probeResult.declarationsCorrupt && !clockResult.declarationsCorrupt,
    lossResult,
  );
  const frozenReasons = Object.freeze(
    [...reasons.values()].map((reason) =>
      Object.freeze({
        ...reason,
        evidenceLines: Object.freeze(reason.evidenceLines),
      }),
    ),
  );
  const status: CaptureQualificationStatus = frozenReasons.some(
    (reason) => reason.severity === 'disqualified',
  )
    ? 'disqualified'
    : frozenReasons.length > 0
      ? 'incomplete'
      : 'qualified';
  return Object.freeze({
    status,
    absoluteLatencyEligible: status === 'qualified',
    reasons: frozenReasons,
    environment,
    probes: probeResult.values,
    clocks: clockResult.values,
    losses: lossResult.values,
    structuralGate,
  });
}

export function absoluteLatencyConfidence(
  qualification: CaptureQualification,
  confidence: TraceConfidence,
): TraceConfidence {
  return qualification.absoluteLatencyEligible ? confidence : 'unverifiable';
}
