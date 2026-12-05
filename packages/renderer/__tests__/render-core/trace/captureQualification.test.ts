import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TRACE_ACTIONS,
  TRACE_CLOCKS,
  TRACE_LOSS_SOURCES,
  TRACE_PROBES,
  TRACE_REASONS,
  TRACE_RECORD_KINDS,
  TRACE_SUBJECTS,
} from '../../../src/render-core/trace/generated/profilerTraceV2';
import {
  absoluteLatencyConfidence,
  qualifyCapture,
} from '../../../src/render-core/trace/analyzer/captureQualification';
import { parseProfileTrace } from '../../../src/render-core/trace/analyzer/profileTraceParser';

function line(value: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify(value)}\n`;
}

const probeInventory = Object.values(TRACE_PROBES).map((probeId) => ({
  probeId,
  state: 'supported',
  trusted: true,
}));

const clockInventory = Object.values(TRACE_CLOCKS).map((clockId) => ({
  clockId,
  state: 'supported',
  trusted: true,
  synchronized: true,
}));

const zeroLossInventory = Object.keys(TRACE_LOSS_SOURCES).map((source) => ({
  source,
  count: 0,
  reported: 0,
}));

const completeCompatibilityInventories = {
  recordKinds: Object.keys(TRACE_RECORD_KINDS),
  actions: Object.keys(TRACE_ACTIONS),
  subjects: Object.keys(TRACE_SUBJECTS),
  reasons: Object.keys(TRACE_REASONS),
};

const completeQualification = {
  buildMode: 'production',
  viewport: {
    deviceWidth: 2880,
    deviceHeight: 1800,
    devicePixelRatio: 2,
    observedRefreshIntervalMs: 16.667,
  },
  profilerMode: 'light',
  enabledProbes: Object.values(TRACE_PROBES),
  host: {
    os: 'macos',
    cpuClass: 'apple-silicon',
    gpuAdapter: 'Apple M3 Max',
    rendererBackend: 'metal',
  },
  synchronizationSupported: true,
  probes: probeInventory,
  clocks: clockInventory,
};

const {
  synchronizationSupported: _synchronizationSupported,
  ...qualificationWithoutSynchronizationSupport
} = completeQualification;

function session(
  qualification: Readonly<Record<string, unknown>> = completeQualification,
  losses: readonly Readonly<Record<string, unknown>>[] = zeroLossInventory,
  capabilityInventory: Readonly<Record<string, unknown>> = {},
): string {
  return [
    {
      v: 2,
      kind: 'trace-capabilities',
      priority: 'health',
      mode: 'light',
      sessionId: 'qualified-session',
      producerId: 4,
      producerSeq: 1,
      monotonicMs: 0,
      scopeId: 1,
      subject: 'session',
      payload: { kind: 'none' },
      sequenceBase: 1,
      ...completeCompatibilityInventories,
      ...capabilityInventory,
    },
    {
      v: 2,
      kind: 'session-start',
      sessionId: 'qualified-session',
      seq: 0,
      producerId: 4,
      producerSeq: 2,
      startedAtUnixMs: 1_700_000_000_000,
      platform: 'native',
      build: 'crystal-2026.08.25',
      qualification,
    },
    {
      v: 2,
      kind: 'session-stop',
      sessionId: 'qualified-session',
      seq: 1,
      producerId: 4,
      producerSeq: 3,
      finishedAtUnixMs: 1_700_000_001_000,
      reactCommitCount: 1,
      renderFrameCount: 1,
      droppedCount: losses.reduce(
        (total, loss) => total + Number(loss.count ?? 0),
        0,
      ),
      persistenceHealth: { degraded: false },
      losses,
    },
  ]
    .map(line)
    .join('');
}

const qualifiedInput = readFileSync(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    'fixtures/qualified-session.ndjson',
  ),
  'utf8',
);

const qualifiedRecordInputs = qualifiedInput
  .trimEnd()
  .split('\n')
  .map((record) => JSON.parse(record) as Record<string, unknown>);

function editQualified(
  edit: (records: Array<Record<string, unknown>>) => void,
): string {
  const records = structuredClone(qualifiedRecordInputs);
  edit(records);
  return records.map(line).join('');
}

const zeroUnreportedLosses = {
  'ts-pending-queue': 0,
  'native-recorder': 0,
  'native-runtime': 0,
  'causal-overflow': 0,
  'session-writer': 0,
};

function causalRecord(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    v: 2,
    kind: 'canvas-event',
    priority: 'correctness',
    mode: 'light',
    sessionId: 'qualified-session',
    producerId: 2,
    producerSeq: 1,
    monotonicMs: 10,
    scopeId: 1,
    payload: { kind: 'none' },
    ...overrides,
  };
}

describe('qualifyCapture', () => {
  it('qualifies a complete release capture with explicit trusted probes and clocks', () => {
    const parsed = parseProfileTrace(session());
    const qualification = qualifyCapture(parsed);

    expect(parsed.analysisRecords).toHaveLength(3);
    expect(qualification.status).toBe('qualified');
    expect(qualification.absoluteLatencyEligible).toBe(true);
    expect(qualification.reasons).toEqual([]);
    expect(qualification.environment).toMatchObject({
      buildMode: 'production',
      gpuAdapter: 'Apple M3 Max',
      rendererBackend: 'metal',
      viewportDeviceWidth: 2880,
      viewportDeviceHeight: 1800,
      devicePixelRatio: 2,
      observedRefreshIntervalMs: 16.667,
      profilerMode: 'light',
    });
    expect(qualification.probes.size).toBe(Object.keys(TRACE_PROBES).length);
    expect(
      qualification.probes.get(TRACE_PROBES.present as never),
    ).toMatchObject({ state: 'supported', trusted: true });
    expect(qualification.clocks).toHaveLength(Object.keys(TRACE_CLOCKS).length);
    expect(qualification.losses).toEqual(
      Object.keys(TRACE_LOSS_SOURCES).map((source) => ({
        source,
        count: 0,
        reported: 0,
        unreported: 0,
      })),
    );
    expect(absoluteLatencyConfidence(qualification, 'confirmed')).toBe(
      'confirmed',
    );
    expect(qualification.structuralGate).toEqual({
      passed: true,
      recordCount: 3,
      analysisRecordCount: 3,
      unexplainedBrokenReferences: 0,
      interiorSequenceGaps: 0,
      provenPrefixGaps: 0,
      malformedRecords: 0,
      interruptedRecords: 0,
      otherStructuralIssues: 0,
      unreportedLossesBySource: {
        'ts-pending-queue': 0,
        'native-recorder': 0,
        'native-runtime': 0,
        'causal-overflow': 0,
        'session-writer': 0,
      },
      failedGates: [],
    });
  });

  const envelopeCases = [
    [
      'missing qualification evidence',
      editQualified((records) => {
        delete records[1]!.qualification;
      }),
      { failedGates: ['session-evidence'] },
    ],
    [
      'multiple independent sessions',
      qualifiedInput + editQualified((records) => {
        for (const record of records) record.sessionId = 'independent-session';
      }),
      {
        recordCount: 6,
        analysisRecordCount: 6,
        failedGates: ['session-evidence'],
      },
    ],
    [
      'missing compatibility inventory',
      editQualified((records) => {
        delete records[0]!.reasons;
      }),
      {
        recordCount: 2,
        analysisRecordCount: 2,
        otherStructuralIssues: 1,
        failedGates: ['trace-compatibility'],
      },
    ],
    [
      'corrupt capability declaration',
      editQualified((records) => {
        records[0]!.sequenceBase = 0;
      }),
      {
        recordCount: 2,
        analysisRecordCount: 2,
        otherStructuralIssues: 1,
        failedGates: ['trace-compatibility'],
      },
    ],
    [
      'unsupported version declaration',
      qualifiedInput + line({
        v: 99,
        kind: 'future-record',
        sessionId: 'qualified-session',
      }),
      {
        recordCount: 4,
        analysisRecordCount: 4,
        otherStructuralIssues: 1,
        failedGates: ['trace-compatibility'],
      },
    ],
    [
      'corrupt version declaration',
      qualifiedInput + line(
        causalRecord({ binaryVersion: 'not-a-version' }),
      ),
      {
        recordCount: 4,
        analysisRecordCount: 4,
        otherStructuralIssues: 1,
        failedGates: ['trace-compatibility'],
      },
    ],
    [
      'conflicting probe declaration',
      editQualified((records) => {
        records[0]!.probes = [
          { probeId: TRACE_PROBES['ts-routing'], state: 'unsupported' },
        ];
      }),
      { failedGates: ['capability-declarations'] },
    ],
    [
      'conflicting clock declaration',
      editQualified((records) => {
        records[0]!.clocks = [
          {
            clockId: TRACE_CLOCKS['performance-now'],
            state: 'unsupported',
          },
        ];
      }),
      { failedGates: ['capability-declarations'] },
    ],
  ] as const;
  const lineageCases = [
    [
      'malformed record',
      qualifiedInput + 'not-json\n',
      { malformedRecords: 1, failedGates: ['complete-records'] },
    ],
    [
      'broken causal reference',
      qualifiedInput + line(
        causalRecord({ causeRef: { producerId: 9, producerSeq: 9 } }),
      ),
      {
        recordCount: 4,
        analysisRecordCount: 4,
        unexplainedBrokenReferences: 1,
        failedGates: ['causal-references'],
      },
    ],
    [
      'producer sequence defect',
      qualifiedInput + line(
        causalRecord({ producerId: 4, producerSeq: 5 }),
      ),
      {
        recordCount: 4,
        analysisRecordCount: 4,
        interiorSequenceGaps: 1,
        failedGates: ['producer-sequences'],
      },
    ],
  ] as const;
  const lossCases = [
    [
      'missing loss inventory',
      editQualified((records) => {
        delete records[2]!.losses;
      }),
      {
        unreportedLossesBySource: {
          'ts-pending-queue': null,
          'native-recorder': null,
          'native-runtime': null,
          'causal-overflow': null,
          'session-writer': null,
        },
        failedGates: ['loss-inventory'],
      },
    ],
    [
      'duplicate loss source',
      editQualified((records) => {
        (records[2]!.losses as Array<Record<string, unknown>>).push({
          source: 'native-runtime',
          count: 0,
          reported: 0,
        });
      }),
      { failedGates: ['loss-inventory'] },
    ],
    [
      'invalid loss total',
      editQualified((records) => {
        (records[2]!.losses as Array<Record<string, unknown>>)[0]!.count = -1;
      }),
      {
        unreportedLossesBySource: {
          ...zeroUnreportedLosses,
          'ts-pending-queue': null,
        },
        failedGates: ['loss-inventory'],
      },
    ],
    [
      'unreported loss total',
      editQualified((records) => {
        (records[2]!.losses as Array<Record<string, unknown>>)[0]!.count = 1;
      }),
      {
        unreportedLossesBySource: {
          ...zeroUnreportedLosses,
          'ts-pending-queue': 1,
        },
        failedGates: ['unreported-loss'],
      },
    ],
  ] as const;

  it.each([
    ['envelope and declarations', envelopeCases],
    ['records and lineage', lineageCases],
    ['loss inventory', lossCases],
  ] as const)('reports exact structural gates for %s', (_, cases) => {
    for (const [label, input, expectedIntegrity] of cases) {
      const parsed = parseProfileTrace(input);
      const qualification = qualifyCapture(parsed);
      expect(qualification.structuralGate, label).toEqual({
        passed: false,
        recordCount: 3,
        analysisRecordCount: 3,
        unexplainedBrokenReferences: 0,
        interiorSequenceGaps: 0,
        provenPrefixGaps: 0,
        malformedRecords: 0,
        interruptedRecords: 0,
        otherStructuralIssues: 0,
        unreportedLossesBySource: zeroUnreportedLosses,
        ...expectedIntegrity,
      });
      if (label === 'unsupported version declaration') {
        expect(parsed.issues).toContainEqual(
          expect.objectContaining({ kind: 'unsupported-json-version' }),
        );
        expect(qualification.status).toBe('incomplete');
        expect(qualification.absoluteLatencyEligible).toBe(false);
        expect(qualification.reasons).toContainEqual(
          expect.objectContaining({ code: 'trace.incomplete' }),
        );
      }
      if (label === 'missing loss inventory') {
        expect(qualification.status).toBe('incomplete');
        expect(qualification.absoluteLatencyEligible).toBe(false);
        expect(qualification.reasons).toContainEqual(
          expect.objectContaining({ code: 'loss.inventory-missing' }),
        );
      }
    }
  });

  it('keeps unknown host facts analyzable but marks the capture incomplete', () => {
    const parsed = parseProfileTrace(
      session({
        ...completeQualification,
        host: {
          ...completeQualification.host,
          gpuAdapter: 'unknown',
          rendererBackend: 'unknown',
        },
        clocks: clockInventory.map((clock) =>
          clock.clockId === TRACE_CLOCKS['display-present']
            ? {
                ...clock,
                state: 'unknown',
                trusted: false,
                synchronized: false,
              }
            : clock,
        ),
      }),
    );
    const qualification = qualifyCapture(parsed);

    expect(parsed.analysisRecords).toHaveLength(3);
    expect(qualification.status).toBe('incomplete');
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        'environment.gpu-adapter-unknown',
        'environment.renderer-backend-unknown',
        'clock.unknown',
      ]),
    );
    expect(absoluteLatencyConfidence(qualification, 'confirmed')).toBe(
      'unverifiable',
    );
  });

  it('distinguishes missing from unsupported synchronization without trusting latency', () => {
    const cases = [
      [
        'missing synchronization support',
        qualificationWithoutSynchronizationSupport,
        'incomplete',
        'clock.synchronization-unknown',
      ],
      [
        'explicitly unsupported synchronization',
        { ...completeQualification, synchronizationSupported: false },
        'disqualified',
        'clock.synchronization-unsupported',
      ],
    ] as const;
    for (const [label, facts, status, reason] of cases) {
      const parsed = parseProfileTrace(session(facts));
      const qualification = qualifyCapture(parsed);

      expect(parsed.analysisRecords).toHaveLength(3);
      expect(qualification.status, label).toBe(status);
      expect(qualification.absoluteLatencyEligible).toBe(false);
      expect(qualification.reasons).toContainEqual(
        expect.objectContaining({ code: reason, severity: status }),
      );
      expect(absoluteLatencyConfidence(qualification, 'confirmed')).toBe(
        'unverifiable',
      );
    }
  });

  it('does not treat a present record as trusted display scanout evidence', () => {
    const displayUnknown = {
      ...completeQualification,
      probes: probeInventory.map((probe) =>
        probe.probeId === TRACE_PROBES.present
          ? { ...probe, state: 'unknown', trusted: false }
          : probe,
      ),
      clocks: clockInventory.map((clock) =>
        clock.clockId === TRACE_CLOCKS['display-present']
          ? {
              ...clock,
              state: 'unknown',
              trusted: false,
              synchronized: false,
            }
          : clock,
      ),
    };
    const parsed = parseProfileTrace(
      `${session(displayUnknown)}${line({
        v: 2,
        kind: 'canvas-event',
        priority: 'performance',
        mode: 'light',
        sessionId: 'qualified-session',
        producerId: 2,
        producerSeq: 1,
        monotonicMs: 10,
        scopeId: 1,
        action: 'present',
        subject: 'present',
        payload: { kind: 'none' },
      })}`,
    );
    const qualification = qualifyCapture(parsed);

    expect(
      parsed.analysisRecords.some(
        (record) => record.value.action === 'present',
      ),
    ).toBe(true);
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['probe.unknown', 'clock.unknown']),
    );
  });

  it('consumes explicit probe and clock inventory from capability records', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(
        session(
          { ...completeQualification, probes: [], clocks: [] },
          zeroLossInventory,
          {
            probes: probeInventory,
            clocks: clockInventory,
          },
        ),
      ),
    );

    expect(qualification.status).toBe('qualified');
    expect(qualification.absoluteLatencyEligible).toBe(true);
    expect(qualification.probes.size).toBe(Object.keys(TRACE_PROBES).length);
    expect(qualification.clocks).toHaveLength(Object.keys(TRACE_CLOCKS).length);
  });

  it('accepts identical probe and clock declarations from session and producer evidence', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(
        session(completeQualification, zeroLossInventory, {
          probes: probeInventory,
          clocks: clockInventory,
        }),
      ),
    );

    expect(qualification.status).toBe('qualified');
    expect(qualification.structuralGate).toMatchObject({
      passed: true,
      failedGates: [],
    });
  });

  it('does not borrow capability inventory from another session', () => {
    const parsed = parseProfileTrace(
      `${session({
        ...completeQualification,
        probes: [],
        clocks: [],
      })}${line({
        v: 2,
        kind: 'trace-capabilities',
        priority: 'health',
        mode: 'light',
        sessionId: 'other-session',
        producerId: 4,
        producerSeq: 1,
        monotonicMs: 0,
        scopeId: 1,
        subject: 'session',
        payload: { kind: 'none' },
        sequenceBase: 1,
        ...completeCompatibilityInventories,
        probes: probeInventory,
        clocks: clockInventory,
      })}`,
    );
    const qualification = qualifyCapture(parsed);

    expect(qualification.status).toBe('incomplete');
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining(['probe.unknown', 'clock.unknown']),
    );
  });

  it('disqualifies each explicit environment, probe and clock defect without losing evidence', () => {
    const cases = [
      [
        'debug build mode',
        { ...completeQualification, buildMode: 'development' },
        'build.debug-mode',
      ],
      [
        'explicit unsupported present probe',
        {
          ...completeQualification,
          probes: probeInventory.map((probe) =>
            probe.probeId === TRACE_PROBES.present
              ? { ...probe, state: 'unsupported', trusted: false }
              : probe,
          ),
        },
        'probe.required-unsupported',
      ],
      [
        'explicit untrusted display clock',
        {
          ...completeQualification,
          clocks: clockInventory.map((clock) =>
            clock.clockId === TRACE_CLOCKS['display-present']
              ? { ...clock, trusted: false }
              : clock,
          ),
        },
        'clock.untrusted',
      ],
    ] as const;
    for (const [label, facts, reason] of cases) {
      const parsed = parseProfileTrace(session(facts));
      const qualification = qualifyCapture(parsed);

      expect(parsed.analysisRecords).toHaveLength(3);
      expect(qualification.status, label).toBe('disqualified');
      expect(qualification.absoluteLatencyEligible).toBe(false);
      expect(qualification.reasons).toContainEqual(
        expect.objectContaining({ code: reason, severity: 'disqualified' }),
      );
      expect(absoluteLatencyConfidence(qualification, 'high-confidence')).toBe(
        'unverifiable',
      );
    }
  });

  it('consumes terminal per-source losses without reconstructing them from sequence gaps', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(
        session(completeQualification, [
          { source: 'native-runtime', count: 5, reported: 3 },
          { source: 'session-writer', count: 2, reported: 2 },
        ]),
      ),
    );

    expect(qualification.status).toBe('incomplete');
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.losses).toContainEqual({
      source: 'native-runtime',
      count: 5,
      reported: 3,
      unreported: 2,
    });
    expect(qualification.losses).toContainEqual({
      source: 'session-writer',
      count: 2,
      reported: 2,
      unreported: 0,
    });
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'loss.recorded' }),
    );
  });

  it('does not borrow terminal losses from another session', () => {
    const parsed = parseProfileTrace(
      `${session()}${line({
        v: 2,
        kind: 'session-stop',
        sessionId: 'other-session',
        seq: 1,
        producerId: 4,
        producerSeq: 1,
        finishedAtUnixMs: 1_700_000_001_000,
        reactCommitCount: 0,
        renderFrameCount: 0,
        droppedCount: 7,
        persistenceHealth: { degraded: false },
        losses: [{ source: 'native-runtime', count: 7, reported: 7 }],
      })}`,
    );
    const qualification = qualifyCapture(parsed);

    expect(qualification.status).toBe('qualified');
    expect(qualification.losses).toContainEqual({
      source: 'native-runtime',
      count: 0,
      reported: 0,
      unreported: 0,
    });
  });

  it('does not fabricate omitted loss sources as exact zero', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(
        session(completeQualification, [
          { source: 'native-runtime', count: 0, reported: 0 },
        ]),
      ),
    );

    expect(qualification.status).toBe('incomplete');
    expect(qualification.losses).toEqual([
      {
        source: 'native-runtime',
        count: 0,
        reported: 0,
        unreported: 0,
      },
    ]);
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'loss.source-missing' }),
    );
  });

  it('disqualifies a duplicate loss source even when the first total is zero', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(
        session(completeQualification, [
          { source: 'native-runtime', count: 0, reported: 0 },
          { source: 'native-runtime', count: 1, reported: 1 },
          ...zeroLossInventory.filter(
            (loss) => loss.source !== 'native-runtime',
          ),
        ]),
      ),
    );

    expect(qualification.status).toBe('disqualified');
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'loss.corrupt' }),
    );
  });

  it('disqualifies duplicate terminal loss inventories', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(
        `${session()}${line({
          v: 2,
          kind: 'session-stop',
          sessionId: 'qualified-session',
          seq: 2,
          producerId: 4,
          producerSeq: 4,
          finishedAtUnixMs: 1_700_000_002_000,
          reactCommitCount: 1,
          renderFrameCount: 1,
          droppedCount: 0,
          persistenceHealth: { degraded: false },
          losses: zeroLossInventory,
        })}`,
      ),
    );

    expect(qualification.structuralGate.failedGates).toEqual(['loss-inventory']);
    expect(qualification.structuralGate.passed).toBe(false);
    expect(qualification.status).toBe('disqualified');
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'loss.corrupt' }),
    );
  });

  it('blocks absolute latency for an unsupported binary payload version', () => {
    const record = line({
        v: 2,
        kind: 'canvas-event',
        priority: 'performance',
        mode: 'light',
        sessionId: 'qualified-session',
        producerId: 2,
        producerSeq: 1,
        monotonicMs: 10,
        scopeId: 1,
        action: 'present',
        subject: 'present',
        binaryVersion: 99,
        payload: { kind: 'none' },
      });
    const parsed = parseProfileTrace(`${session()}${record}`);
    const qualification = qualifyCapture(parsed);

    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ kind: 'unsupported-binary-version' }),
    );
    expect(qualification.status).toBe('incomplete');
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'trace.incomplete' }),
    );
  });

  it('ignores session-bearing parse issues from another session', () => {
    const parsed = parseProfileTrace(
      `${session()}${line({
        v: 2,
        kind: 'canvas-event',
        sessionId: 'other-session',
        producerId: 2,
        producerSeq: 1,
      })}`,
    );
    const qualification = qualifyCapture(parsed);

    expect(parsed.issues).toContainEqual(
      expect.objectContaining({
        kind: 'invalid-record-shape',
        sessionId: 'other-session',
      }),
    );
    expect(qualification.status).toBe('qualified');
    expect(qualification.absoluteLatencyEligible).toBe(true);
  });

  it('retains capture-global parse issues as qualification blockers', () => {
    const parsed = parseProfileTrace(`${session()}not-json\n`);
    const qualification = qualifyCapture(parsed);

    const issue = parsed.issues.find(
      (candidate) => candidate.kind === 'malformed-line',
    );
    expect(issue).toBeDefined();
    expect(issue).not.toHaveProperty('sessionId');
    expect(qualification.status).toBe('disqualified');
    expect(qualification.absoluteLatencyEligible).toBe(false);
  });

  it('marks malformed qualification records disqualified while preserving valid records', () => {
    const parsed = parseProfileTrace(
      `${session()}${line({
        v: 2,
        kind: 'canvas-event',
        sessionId: 'qualified-session',
        producerId: 2,
        producerSeq: 1,
      })}`,
    );
    const qualification = qualifyCapture(parsed);

    expect(parsed.analysisRecords).toHaveLength(3);
    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ kind: 'invalid-record-shape' }),
    );
    expect(qualification.status).toBe('disqualified');
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'trace.corrupt' }),
    );
  });
});
