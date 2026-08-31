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
  buildIdentity: 'crystal-2026.08.25',
  gitIdentity: '0123456789abcdef0123456789abcdef01234567',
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

function editSession(
  edit: (records: Array<Record<string, unknown>>) => void,
): string {
  const records = session()
    .trimEnd()
    .split('\n')
    .map((record) => JSON.parse(record) as Record<string, unknown>);
  edit(records);
  return records.map(line).join('');
}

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
      buildIdentity: 'crystal-2026.08.25',
      gitIdentity: '0123456789abcdef0123456789abcdef01234567',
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

  it.each([
    [
      'missing qualification evidence',
      editSession((records) => {
        delete records[1]!.qualification;
      }),
      ['session-evidence'],
    ],
    [
      'multiple independent sessions',
      `${session()}${session().replaceAll(
        'qualified-session',
        'independent-session',
      )}`,
      ['session-evidence'],
    ],
    [
      'missing compatibility inventory',
      editSession((records) => {
        delete records[0]!.reasons;
      }),
      ['trace-compatibility'],
    ],
    [
      'corrupt capability declaration',
      editSession((records) => {
        records[0]!.sequenceBase = 0;
      }),
      ['trace-compatibility'],
    ],
    [
      'unsupported version declaration',
      `${session()}${line({
        v: 99,
        kind: 'future-record',
        sessionId: 'qualified-session',
      })}`,
      ['trace-compatibility'],
    ],
    [
      'corrupt version declaration',
      `${session()}${line(causalRecord({ binaryVersion: 'not-a-version' }))}`,
      ['trace-compatibility'],
    ],
    [
      'conflicting probe declaration',
      editSession((records) => {
        records[0]!.probes = [
          { probeId: TRACE_PROBES['ts-routing'], state: 'unsupported' },
        ];
      }),
      ['capability-declarations'],
    ],
    [
      'conflicting clock declaration',
      editSession((records) => {
        records[0]!.clocks = [
          {
            clockId: TRACE_CLOCKS['performance-now'],
            state: 'unsupported',
          },
        ];
      }),
      ['capability-declarations'],
    ],
    ['malformed record', `${session()}not-json\n`, ['complete-records']],
    [
      'broken causal reference',
      `${session()}${line(
        causalRecord({ causeRef: { producerId: 9, producerSeq: 9 } }),
      )}`,
      ['causal-references'],
    ],
    [
      'producer sequence defect',
      `${session()}${line(causalRecord({ producerId: 4, producerSeq: 5 }))}`,
      ['producer-sequences'],
    ],
    [
      'missing loss inventory',
      editSession((records) => {
        delete records[2]!.losses;
      }),
      ['loss-inventory'],
    ],
    [
      'duplicate terminal loss inventory',
      `${session()}${line({
        ...(JSON.parse(session().trimEnd().split('\n')[2]!) as Record<
          string,
          unknown
        >),
        seq: 2,
        producerSeq: 4,
      })}`,
      ['loss-inventory'],
    ],
    [
      'duplicate loss source',
      editSession((records) => {
        (records[2]!.losses as Array<Record<string, unknown>>).push({
          source: 'native-runtime',
          count: 0,
          reported: 0,
        });
      }),
      ['loss-inventory'],
    ],
    [
      'invalid loss total',
      editSession((records) => {
        (records[2]!.losses as Array<Record<string, unknown>>)[0]!.count = -1;
      }),
      ['loss-inventory'],
    ],
    [
      'unreported loss total',
      editSession((records) => {
        (records[2]!.losses as Array<Record<string, unknown>>)[0]!.count = 1;
      }),
      ['unreported-loss'],
    ],
  ] as const)(
    'reports the exact structural gate for %s',
    (_, input, failedGates) => {
      const qualification = qualifyCapture(parseProfileTrace(input));

      expect(qualification.structuralGate.failedGates).toEqual(failedGates);
      expect(qualification.structuralGate.passed).toBe(false);
    },
  );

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

  it.each([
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
  ] as const)(
    'keeps %s analyzable but ineligible for absolute latency',
    (_, facts, status, reason) => {
      const parsed = parseProfileTrace(session(facts));
      const qualification = qualifyCapture(parsed);

      expect(parsed.analysisRecords).toHaveLength(3);
      expect(qualification.status).toBe(status);
      expect(qualification.absoluteLatencyEligible).toBe(false);
      expect(qualification.reasons).toContainEqual(
        expect.objectContaining({ code: reason, severity: status }),
      );
      expect(absoluteLatencyConfidence(qualification, 'confirmed')).toBe(
        'unverifiable',
      );
    },
  );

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

  it.each([
    [
      'debug build mode',
      { ...completeQualification, buildMode: 'development' },
      'build.debug-mode',
    ],
    [
      'corrupt git identity',
      { ...completeQualification, gitIdentity: '../not-a-commit' },
      'build.identity-corrupt',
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
  ])(
    'disqualifies %s without discarding parsed evidence',
    (_, facts, reason) => {
      const parsed = parseProfileTrace(session(facts));
      const qualification = qualifyCapture(parsed);

      expect(parsed.analysisRecords).toHaveLength(3);
      expect(qualification.status).toBe('disqualified');
      expect(qualification.absoluteLatencyEligible).toBe(false);
      expect(qualification.reasons).toContainEqual(
        expect.objectContaining({ code: reason, severity: 'disqualified' }),
      );
      expect(absoluteLatencyConfidence(qualification, 'high-confidence')).toBe(
        'unverifiable',
      );
    },
  );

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

    expect(qualification.status).toBe('disqualified');
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'loss.corrupt' }),
    );
  });

  it('treats an absent terminal loss inventory as incomplete rather than assuming zero loss', () => {
    const qualification = qualifyCapture(
      parseProfileTrace(session().replace(/,"losses":\[[^\]]*\]/, '')),
    );

    expect(qualification.status).toBe('incomplete');
    expect(qualification.absoluteLatencyEligible).toBe(false);
    expect(qualification.reasons).toContainEqual(
      expect.objectContaining({ code: 'loss.inventory-missing' }),
    );
  });

  it.each([
    [
      'unsupported JSON record version',
      line({
        v: 99,
        kind: 'future-record',
        sessionId: 'qualified-session',
      }),
      'unsupported-json-version',
    ],
    [
      'unsupported binary payload version',
      line({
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
      }),
      'unsupported-binary-version',
    ],
  ])('blocks absolute latency for an %s', (_, record, issueKind) => {
    const parsed = parseProfileTrace(`${session()}${record}`);
    const qualification = qualifyCapture(parsed);

    expect(parsed.issues).toContainEqual(
      expect.objectContaining({ kind: issueKind }),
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
