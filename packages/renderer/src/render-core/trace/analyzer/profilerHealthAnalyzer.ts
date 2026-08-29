import {
  TRACE_PROBES,
  type TraceSiteCatalogEntryV2,
} from '../generated/profilerTraceV2';
import type { TraceConfidence } from '../traceTypes';
import type {
  ParsedProfileTraceRecord,
  ProfileTraceParseIssue,
  ProfileTraceParseResult,
  ProfileTraceRef,
} from './profileTraceParser';

export type ProfilerHealthFindingId =
  | 'profiler.records-dropped'
  | 'profiler.sequence-gap'
  | 'profiler.broken-cause-ref'
  | 'profiler.sink-degraded'
  | 'profiler.heartbeat-missing'
  | 'profiler.unsupported-capability'
  | 'profiler.interrupted-session';

export type ProfilerHealthSeverity = 'warning' | 'error';

export interface ProfilerHealthFinding {
  readonly id: ProfilerHealthFindingId;
  readonly severity: ProfilerHealthSeverity;
  readonly confidence: TraceConfidence;
  readonly incidentId: number | null;
  readonly evidenceRefs: readonly ProfileTraceRef[];
  readonly evidenceLines: readonly number[];
  readonly missingEvidence: readonly string[];
  readonly description: string;
  readonly nextAction: string;
  readonly rootSite: TraceSiteCatalogEntryV2 | null;
  readonly contributingSites: readonly TraceSiteCatalogEntryV2[];
}

interface Evidence {
  readonly lineNumber: number;
  readonly sessionId?: string;
  readonly incidentId?: number;
  readonly ref?: ProfileTraceRef;
  readonly site?: TraceSiteCatalogEntryV2 | null;
}

const FINDING_ORDER: readonly ProfilerHealthFindingId[] = [
  'profiler.records-dropped',
  'profiler.sequence-gap',
  'profiler.broken-cause-ref',
  'profiler.sink-degraded',
  'profiler.heartbeat-missing',
  'profiler.unsupported-capability',
  'profiler.interrupted-session',
];

const FINDING_COPY: Readonly<
  Record<
    ProfilerHealthFindingId,
    {
      severity: ProfilerHealthSeverity;
      description: string;
      nextAction: string;
    }
  >
> = {
  'profiler.records-dropped': {
    severity: 'warning',
    description: 'Profiler records were dropped before analysis.',
    nextAction:
      'Inspect the reported producer and scope, then repeat the capture with more trace capacity.',
  },
  'profiler.sequence-gap': {
    severity: 'warning',
    description: 'A producer sequence has a gap, duplicate, or regression.',
    nextAction:
      'Inspect persistence and producer lifecycle evidence around the affected sequence.',
  },
  'profiler.broken-cause-ref': {
    severity: 'error',
    description:
      'An explicit causal reference or lineage declaration is unresolved.',
    nextAction:
      'Capture the missing producer records and verify causal context propagation.',
  },
  'profiler.sink-degraded': {
    severity: 'error',
    description:
      'The profiler sink or session persistence reported degradation.',
    nextAction:
      'Inspect writer capacity and persistence errors before interpreting canvas evidence.',
  },
  'profiler.heartbeat-missing': {
    severity: 'error',
    description:
      'event-loop-heartbeat-missed: the native watchdog observed a missed WebContent event-loop heartbeat window.',
    nextAction:
      'Inspect queue, transport, render, and present probe evidence independently for this incident.',
  },
  'profiler.unsupported-capability': {
    severity: 'warning',
    description:
      'A producer or parser explicitly reported an unsupported trace capability.',
    nextAction:
      'Capture with a compatible producer/schema or add the missing instrumentation.',
  },
  'profiler.interrupted-session': {
    severity: 'error',
    description: 'The trace ended with an incomplete final record.',
    nextAction:
      'Repeat the capture and allow the session writer to finish and flush.',
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positive(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function recordIncident(record: ParsedProfileTraceRecord): number | undefined {
  return positive(record.value.incidentId)
    ? record.value.incidentId
    : undefined;
}

function evidenceForRecord(record: ParsedProfileTraceRecord): Evidence {
  return {
    lineNumber: record.lineNumber,
    ...(record.sessionId === undefined ? {} : { sessionId: record.sessionId }),
    ...(recordIncident(record) === undefined
      ? {}
      : { incidentId: recordIncident(record) }),
    ...(record.producerRef === undefined ? {} : { ref: record.producerRef }),
    ...(record.site === undefined ? {} : { site: record.site }),
  };
}

function recordForIssue(
  result: ProfileTraceParseResult,
  issue: ProfileTraceParseIssue,
): ParsedProfileTraceRecord | undefined {
  return result.records.find((record) => {
    if (record.lineNumber !== issue.lineNumber) return false;
    if (issue.producerRef === undefined) return true;
    return (
      record.producerRef?.producerId === issue.producerRef.producerId &&
      record.producerRef.producerSeq === issue.producerRef.producerSeq
    );
  });
}

function precedingSession(
  result: ProfileTraceParseResult,
  lineNumber: number,
): string | undefined {
  for (let index = result.records.length - 1; index >= 0; index -= 1) {
    const record = result.records[index]!;
    if (record.lineNumber < lineNumber && record.sessionId !== undefined) {
      return record.sessionId;
    }
  }
  return undefined;
}

function evidenceForIssue(
  result: ProfileTraceParseResult,
  issue: ProfileTraceParseIssue,
): Evidence {
  const record = recordForIssue(result, issue);
  return {
    lineNumber: issue.lineNumber,
    ...(issue.sessionId === undefined
      ? precedingSession(result, issue.lineNumber) === undefined
        ? {}
        : { sessionId: precedingSession(result, issue.lineNumber) }
      : { sessionId: issue.sessionId }),
    ...(issue.producerRef === undefined ? {} : { ref: issue.producerRef }),
    ...(record?.site === undefined ? {} : { site: record.site }),
    ...(record === undefined || recordIncident(record) === undefined
      ? {}
      : { incidentId: recordIncident(record) }),
  };
}

function evidenceKey(evidence: Evidence): string {
  return evidence.ref === undefined
    ? `line:${evidence.lineNumber}`
    : `ref:${evidence.ref.producerId}:${evidence.ref.producerSeq}`;
}

function orderedUniqueEvidence(
  values: readonly Evidence[],
): readonly Evidence[] {
  const seen = new Set<string>();
  return Object.freeze(
    values.filter((value) => {
      const key = evidenceKey(value);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}

function commonIncident(evidence: readonly Evidence[]): number | null {
  if (evidence.length === 0) return null;
  const values = new Set(evidence.map((item) => item.incidentId ?? null));
  if (values.size !== 1) return null;
  return evidence[0]?.incidentId ?? null;
}

function sites(evidence: readonly Evidence[]): {
  rootSite: TraceSiteCatalogEntryV2 | null;
  contributingSites: readonly TraceSiteCatalogEntryV2[];
} {
  const known: TraceSiteCatalogEntryV2[] = [];
  const ids = new Set<number>();
  for (const item of evidence) {
    if (
      item.site === undefined ||
      item.site === null ||
      ids.has(item.site.id)
    ) {
      continue;
    }
    ids.add(item.site.id);
    known.push(item.site);
  }
  return {
    rootSite: known[0] ?? null,
    contributingSites: Object.freeze(known.slice(1)),
  };
}

function makeFinding(
  id: ProfilerHealthFindingId,
  evidenceInput: readonly Evidence[],
  options: {
    confidence?: TraceConfidence;
    incidentId?: number | null;
    missingEvidence?: readonly string[];
  } = {},
): ProfilerHealthFinding {
  const evidence = orderedUniqueEvidence(evidenceInput);
  const copy = FINDING_COPY[id];
  return Object.freeze({
    id,
    severity: copy.severity,
    confidence: options.confidence ?? 'confirmed',
    incidentId: options.incidentId ?? commonIncident(evidence),
    evidenceRefs: Object.freeze(
      evidence.flatMap((item) => (item.ref === undefined ? [] : [item.ref])),
    ),
    evidenceLines: Object.freeze(
      evidence.flatMap((item) =>
        item.ref === undefined ? [item.lineNumber] : [],
      ),
    ),
    missingEvidence: Object.freeze([...(options.missingEvidence ?? [])]),
    description: copy.description,
    nextAction: copy.nextAction,
    ...sites(evidence),
  });
}

function sessionKey(sessionId: string | undefined): string {
  return sessionId ?? '<unknown-session>';
}

function groupedEvidence(
  sources: readonly Evidence[],
  key: (source: Evidence) => string = (source) => sessionKey(source.sessionId),
): readonly (readonly Evidence[])[] {
  const groups = new Map<string, Evidence[]>();
  for (const source of sources) {
    const groupKey = key(source);
    const group = groups.get(groupKey);
    if (group === undefined) groups.set(groupKey, [source]);
    else group.push(source);
  }
  return [...groups.values()];
}

function droppedFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const evidence = result.analysisRecords
    .filter((record) => {
      if (record.value.kind !== 'records-dropped') return false;
      if (record.version === 1) return positive(record.value.count);
      if (record.value.reason === 'records-dropped') return true;
      if (
        !isObject(record.value.payload) ||
        !Array.isArray(record.value.payload.drops)
      ) {
        return false;
      }
      return record.value.payload.drops.some(
        (drop) => isObject(drop) && positive(drop.count),
      );
    })
    .map(evidenceForRecord);
  return groupedEvidence(evidence).map((group) =>
    makeFinding('profiler.records-dropped', group),
  );
}

function sequenceFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const evidence = result.issues
    .filter(
      (issue) =>
        issue.kind === 'sequence-gap' ||
        issue.kind === 'sequence-duplicate' ||
        issue.kind === 'sequence-regression',
    )
    .map((issue) => evidenceForIssue(result, issue));
  return groupedEvidence(
    evidence,
    (source) =>
      `${sessionKey(source.sessionId)}:${source.ref?.producerId ?? 'unknown'}`,
  ).map((group) => makeFinding('profiler.sequence-gap', group));
}

function brokenCauseFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const issueEvidence = result.issues
    .filter((issue) => issue.kind === 'broken-cause-ref')
    .map((issue) => evidenceForIssue(result, issue));
  const directRecords = result.analysisRecords.filter(
    (record) => record.value.reason === 'broken-causal-lineage',
  );
  const evidence = [...directRecords.map(evidenceForRecord), ...issueEvidence];
  return groupedEvidence(
    evidence,
    (source) =>
      `${sessionKey(source.sessionId)}:${source.ref?.producerId ?? 'unknown'}`,
  ).map((group) => {
    const directWithoutRef = directRecords.some(
      (record) =>
        group.some(
          (item) =>
            item.ref?.producerId === record.producerRef?.producerId &&
            item.ref?.producerSeq === record.producerRef?.producerSeq,
        ) && record.causalRefs.length === 0,
    );
    return makeFinding('profiler.broken-cause-ref', group, {
      missingEvidence: directWithoutRef ? ['concrete-cause-ref'] : [],
    });
  });
}

function watchdogLoss(record: ParsedProfileTraceRecord): boolean {
  return (
    record.producerRef?.producerId === 3 &&
    record.value.kind === 'profiler-health' &&
    record.value.reason !== 'unsupported-capability' &&
    (positive(record.value.count) || positive(record.value.sampleTotal))
  );
}

function persistenceDegraded(record: ParsedProfileTraceRecord): boolean {
  return (
    record.category === 'v2-session' &&
    record.value.kind === 'session-stop' &&
    isObject(record.value.persistenceHealth) &&
    record.value.persistenceHealth.degraded === true
  );
}

function sinkFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const evidence = result.analysisRecords
    .filter(
      (record) =>
        record.value.reason === 'sink-degraded' ||
        watchdogLoss(record) ||
        persistenceDegraded(record),
    )
    .map(evidenceForRecord);
  return groupedEvidence(evidence).map((group) =>
    makeFinding('profiler.sink-degraded', group),
  );
}

function heartbeatFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const declaredProbe = (
    probeId: number,
    sessionId: string | undefined,
  ): boolean => {
    const declarations: Record<string, unknown>[] = [];
    const enabledInventories: readonly unknown[][] = result.analysisRecords
      .filter(
        (record) =>
          record.sessionId === sessionId &&
          record.value.kind === 'session-start' &&
          isObject(record.value.qualification) &&
          Array.isArray(record.value.qualification.enabledProbes),
      )
      .map(
        (record) =>
          (record.value.qualification as Record<string, unknown>)
            .enabledProbes as unknown[],
      );
    for (const record of result.analysisRecords) {
      if (record.sessionId !== sessionId) continue;
      const values: unknown[] = [];
      if (record.value.kind === 'trace-capabilities') {
        values.push(record.value.probes);
      } else if (
        record.value.kind === 'session-start' &&
        isObject(record.value.qualification)
      ) {
        values.push(record.value.qualification.probes);
      }
      for (const value of values) {
        if (!Array.isArray(value)) continue;
        declarations.push(
          ...value.filter(
            (candidate): candidate is Record<string, unknown> =>
              isObject(candidate) && candidate.probeId === probeId,
          ),
        );
      }
    }
    return (
      enabledInventories.length > 0 &&
      enabledInventories.every((enabled) => enabled.includes(probeId)) &&
      declarations.length > 0 &&
      declarations.every(
        (declaration) =>
          declaration.state === 'supported' && declaration.trusted === true,
      )
    );
  };
  const probeEvidence = [
    [TRACE_PROBES.queue, 'queue-probe'],
    [TRACE_PROBES['ts-routing'], 'transport-probe'],
    [TRACE_PROBES['native-cpu'], 'render-probe'],
    [TRACE_PROBES.present, 'present-probe'],
  ] as const;
  const starts = result.analysisRecords.filter(
    (record) =>
      record.producerRef?.producerId === 3 &&
      record.value.kind === 'incident-start' &&
      record.value.reason === 'heartbeat-missing',
  );
  const groupedStarts = new Map<string, ParsedProfileTraceRecord[]>();
  for (const start of starts) {
    const incidentId = recordIncident(start);
    const key = `${sessionKey(start.sessionId)}:${start.producerRef!.producerId}:${
      incidentId ?? '<missing-incident>'
    }`;
    const group = groupedStarts.get(key);
    if (group === undefined) groupedStarts.set(key, [start]);
    else group.push(start);
  }
  return [...groupedStarts.values()].map((group) => {
    const start = group[0]!;
    const incidentId = recordIncident(start);
    const nativePreWindow = [...result.analysisRecords]
      .reverse()
      .find(
        (record) =>
          record.sessionId === start.sessionId &&
          record.producerRef?.producerId === 2 &&
          record.lineNumber < start.lineNumber,
      );
    const watchdogHealth = result.analysisRecords.filter(
      (record) =>
        incidentId !== undefined &&
        record.sessionId === start.sessionId &&
        record.producerRef?.producerId === 3 &&
        record.value.kind === 'profiler-health' &&
        recordIncident(record) === incidentId,
    );
    const recovery = result.analysisRecords.filter(
      (record) =>
        incidentId !== undefined &&
        record.sessionId === start.sessionId &&
        record.producerRef?.producerId === 3 &&
        record.value.kind === 'incident-stop' &&
        recordIncident(record) === incidentId,
    );
    const missingEvidence = [
      ...(incidentId === undefined ? ['incident-identity'] : []),
      ...(nativePreWindow === undefined ? ['native-render-pre-window'] : []),
      ...(watchdogHealth.length === 0 ? ['watchdog-profiler-health'] : []),
      ...probeEvidence.flatMap(([probeId, label]) =>
        declaredProbe(probeId, start.sessionId) ? [] : [label],
      ),
    ];
    const confidence: TraceConfidence =
      incidentId === undefined
        ? 'unverifiable'
        : missingEvidence.length === 0
          ? 'high-confidence'
          : missingEvidence.length === 1
            ? 'suspected'
            : 'unverifiable';
    return makeFinding(
      'profiler.heartbeat-missing',
      [
        ...group.map(evidenceForRecord),
        ...(nativePreWindow === undefined
          ? []
          : [evidenceForRecord(nativePreWindow)]),
        ...watchdogHealth.map(evidenceForRecord),
        ...recovery.map(evidenceForRecord),
      ],
      {
        confidence,
        incidentId: incidentId ?? null,
        missingEvidence,
      },
    );
  });
}

function unsupportedFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const evidence = [
    ...result.analysisRecords
      .filter((record) => record.value.reason === 'unsupported-capability')
      .map(evidenceForRecord),
    ...result.issues
      .filter(
        (issue) =>
          issue.kind === 'unsupported-json-version' ||
          issue.kind === 'unsupported-binary-version',
      )
      .map((issue) => evidenceForIssue(result, issue)),
  ];
  return groupedEvidence(evidence).map((group) =>
    makeFinding('profiler.unsupported-capability', group),
  );
}

function interruptionFindings(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const evidence = result.issues
    .filter((issue) => issue.kind === 'interrupted-session')
    .map((issue) => evidenceForIssue(result, issue));
  return groupedEvidence(evidence).map((group) =>
    makeFinding('profiler.interrupted-session', group),
  );
}

export function analyzeProfilerHealth(
  result: ProfileTraceParseResult,
): readonly ProfilerHealthFinding[] {
  const findings = [
    ...droppedFindings(result),
    ...sequenceFindings(result),
    ...brokenCauseFindings(result),
    ...sinkFindings(result),
    ...heartbeatFindings(result),
    ...unsupportedFindings(result),
    ...interruptionFindings(result),
  ];
  return Object.freeze(
    findings.sort(
      (left, right) =>
        FINDING_ORDER.indexOf(left.id) - FINDING_ORDER.indexOf(right.id),
    ),
  );
}
