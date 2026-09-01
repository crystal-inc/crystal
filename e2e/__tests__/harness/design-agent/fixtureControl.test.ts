import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDesignAgentFixtureControl,
  type DesignAgentFixtureScenarioId,
} from '../../../harness/design-agent/fixtureControl.ts';

const SCENARIO =
  'happy-vertical' as const satisfies DesignAgentFixtureScenarioId;
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);

function successfulActivation() {
  return new Response(
    JSON.stringify({
      schemaVersion: 1,
      scenarioId: SCENARIO,
      leaseId: 'lease-1',
      launchUrl: 'http://127.0.0.1:4312/auth/oidc/start?fixtureLeaseId=lease-1',
      actorId: 'actor-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    }),
    { status: 201, headers: { 'content-type': 'application/json' } },
  );
}

function successfulObservation(
  overrides: Readonly<Record<string, unknown>> = {},
) {
  return new Response(
    JSON.stringify({
      schemaVersion: 1,
      scenarioId: SCENARIO,
      leaseId: 'lease-1',
      state: 'RUNNING',
      providerEffects: [],
      canonicalEvidence: [],
      durableSequences: [1, 2],
      presenceTicks: [],
      timingEvidence: {
        heartbeats: [],
        connectionDegradedTransitions: [],
      },
      checkpointIds: [],
      terminalOutcomeCodes: [],
      auditMarkers: [],
      disabledWorkerSettlements: {
        memory: 'DISABLED',
        designToCode: 'DISABLED',
        codeToDesign: 'DISABLED',
      },
      ...overrides,
    }),
    { headers: { 'content-type': 'application/json' } },
  );
}

function successfulCanonicalEvidence() {
  return {
    actorId: 'actor-1',
    workspaceId: 'workspace-1',
    documentId: 'document-1',
    runId: 'run-1',
    receipt: {
      transactionId: 'transaction-1',
      commitId: 'commit-1',
      resultVersionId: 'result-version-1',
      canonicalDocumentVersion: 17,
      canonicalDocumentHash: HASH_A,
      persistenceReceiptId: 'persistence-receipt-1',
      authoritativeCommitEventId: 'commit-event-1',
      authoritativeCommitHash: HASH_B,
      receiptHash: HASH_C,
      patchHash: HASH_D,
      committedRevision: 'revision-1',
    },
    collaborationObservation: {
      transactionId: 'transaction-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
      committedRevision: 'revision-1',
      serverSequence: 17,
      stateHash: HASH_A,
    },
    browserObservation: {
      transactionId: 'transaction-1',
      actorId: 'actor-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
      committedRevision: 'revision-1',
      serverSequence: 17,
      stateHash: HASH_A,
      rendererStateHash: HASH_A,
    },
  } as const;
}

test('fixture control fails closed before network access when real-stack authority is absent', () => {
  let calls = 0;

  assert.throws(
    () =>
      createDesignAgentFixtureControl({}, async () => {
        calls += 1;
        return successfulActivation();
      }),
    /CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL.*CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN/,
  );
  assert.equal(calls, 0);
});

test('activation binds one scenario and execution identity to the authenticated control plane', async () => {
  const requests: Request[] = [];
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) => {
      requests.push(request);
      return successfulActivation();
    },
  );

  const activation = await control.activate(SCENARIO, 'e2e-run-1');

  assert.deepEqual(activation, {
    schemaVersion: 1,
    scenarioId: SCENARIO,
    leaseId: 'lease-1',
    launchUrl: 'http://127.0.0.1:4312/auth/oidc/start?fixtureLeaseId=lease-1',
    actorId: 'actor-1',
    workspaceId: 'workspace-1',
    documentId: 'document-1',
  });
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0]?.url,
    'http://127.0.0.1:4311/v1/design-agent/scenarios',
  );
  assert.equal(requests[0]?.method, 'POST');
  assert.equal(
    requests[0]?.headers.get('authorization'),
    'Bearer fixture-token',
  );
  assert.deepEqual(await requests[0]?.json(), {
    schemaVersion: 1,
    scenarioId: SCENARIO,
    executionRunId: 'e2e-run-1',
  });
});

test('activation carries the authenticated actor for later resource binding', async () => {
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async () => successfulActivation(),
  );

  const activation = await control.activate(SCENARIO, 'e2e-run-1');
  assert.equal(activation.actorId, 'actor-1');
});

test('activation rejects a cross-scenario or non-loopback launch authority', async () => {
  for (const response of [
    {
      ...JSON.parse(await successfulActivation().text()),
      scenarioId: 'stream-disconnect-replay',
    },
    {
      ...JSON.parse(await successfulActivation().text()),
      launchUrl: 'https://example.com/e2e-bootstrap',
    },
  ]) {
    const control = createDesignAgentFixtureControl(
      {
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
      },
      async () =>
        new Response(JSON.stringify(response), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
    );

    await assert.rejects(
      () => control.activate(SCENARIO, 'e2e-run-1'),
      /invalid design-agent fixture activation/i,
    );
  }
});

test('observation rejects a scenario that differs from its exact activation', async () => {
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) => {
      if (request.method === 'POST') return successfulActivation();
      return successfulObservation({
        scenarioId: 'stream-disconnect-replay',
      });
    },
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  await assert.rejects(
    () => control.observe('lease-1'),
    /invalid design-agent fixture observation/i,
  );
});

test('observation rejects a lease that differs from its exact activation', async () => {
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) =>
      request.method === 'POST'
        ? successfulActivation()
        : successfulObservation({ leaseId: 'foreign-lease' }),
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  await assert.rejects(
    () => control.observe('lease-1'),
    /invalid design-agent fixture observation/i,
  );
});

test('observation rejects non-positive or 1,000 ms presence heartbeat gaps', async () => {
  const invalidTimes = [
    ['2026-09-01T10:00:00.000Z', '2026-09-01T10:00:00.000Z'],
    ['2026-09-01T10:00:00.001Z', '2026-09-01T10:00:00.000Z'],
    ['2026-09-01T10:00:00.000Z', '2026-09-01T10:00:01.000Z'],
  ] as const;

  for (const [first, second] of invalidTimes) {
    const control = createDesignAgentFixtureControl(
      {
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
      },
      async (request) => {
        if (request.method === 'POST') return successfulActivation();
        return successfulObservation({
          presenceTicks: [
            {
              presenceOrdinal: 1,
              sequence: 1,
              observedRunSequence: 1,
              durable: false,
              streamClass: 'TELEMETRY',
              emittedAt: first,
            },
            {
              presenceOrdinal: 2,
              sequence: 1,
              observedRunSequence: 1,
              durable: false,
              streamClass: 'TELEMETRY',
              emittedAt: second,
            },
          ],
        });
      },
    );

    await control.activate(SCENARIO, 'e2e-run-1');
    await assert.rejects(
      () => control.observe('lease-1'),
      /invalid design-agent fixture observation/i,
    );
  }
});

test('observation carries raw 750 ms heartbeat schedule and 900 ms degraded deadline evidence', async () => {
  const presenceTicks = [
    {
      presenceOrdinal: 1,
      sequence: 1,
      observedRunSequence: 1,
      durable: false,
      streamClass: 'TELEMETRY',
      emittedAt: '2026-09-01T10:00:00.010Z',
    },
    {
      presenceOrdinal: 2,
      sequence: 1,
      observedRunSequence: 1,
      durable: false,
      streamClass: 'TELEMETRY',
      emittedAt: '2026-09-01T10:00:00.760Z',
    },
    {
      presenceOrdinal: 3,
      sequence: 1,
      observedRunSequence: 1,
      durable: false,
      streamClass: 'TELEMETRY',
      emittedAt: '2026-09-01T10:00:01.510Z',
    },
  ] as const;
  const timingEvidence = {
    heartbeats: [
      {
        presenceOrdinal: 1,
        scheduledAt: '2026-09-01T10:00:00.000Z',
        emittedAt: '2026-09-01T10:00:00.010Z',
      },
      {
        presenceOrdinal: 2,
        scheduledAt: '2026-09-01T10:00:00.750Z',
        emittedAt: '2026-09-01T10:00:00.760Z',
      },
      {
        presenceOrdinal: 3,
        scheduledAt: '2026-09-01T10:00:01.500Z',
        emittedAt: '2026-09-01T10:00:01.510Z',
      },
    ],
    connectionDegradedTransitions: [
      {
        observedRunSequence: 1,
        silenceStartedAt: '2026-09-01T10:00:02.000Z',
        connectionDegradedAt: '2026-09-01T10:00:02.900Z',
      },
    ],
  } as const;
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) =>
      request.method === 'POST'
        ? successfulActivation()
        : successfulObservation({ presenceTicks, timingEvidence }),
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  const observation = await control.observe('lease-1');
  assert.deepEqual(observation.timingEvidence, timingEvidence);
});

test('observation rejects a non-750 ms schedule or degradation after 900 ms', async () => {
  const invalidEvidence = [
    {
      presenceTicks: [
        {
          presenceOrdinal: 1,
          sequence: 1,
          observedRunSequence: 1,
          durable: false,
          streamClass: 'TELEMETRY',
          emittedAt: '2026-09-01T10:00:00.010Z',
        },
        {
          presenceOrdinal: 2,
          sequence: 1,
          observedRunSequence: 1,
          durable: false,
          streamClass: 'TELEMETRY',
          emittedAt: '2026-09-01T10:00:00.759Z',
        },
      ],
      timingEvidence: {
        heartbeats: [
          {
            presenceOrdinal: 1,
            scheduledAt: '2026-09-01T10:00:00.000Z',
            emittedAt: '2026-09-01T10:00:00.010Z',
          },
          {
            presenceOrdinal: 2,
            scheduledAt: '2026-09-01T10:00:00.749Z',
            emittedAt: '2026-09-01T10:00:00.759Z',
          },
        ],
        connectionDegradedTransitions: [],
      },
    },
    {
      timingEvidence: {
        heartbeats: [],
        connectionDegradedTransitions: [
          {
            observedRunSequence: 1,
            silenceStartedAt: '2026-09-01T10:00:00.000Z',
            connectionDegradedAt: '2026-09-01T10:00:00.901Z',
          },
        ],
      },
    },
  ];

  for (const evidence of invalidEvidence) {
    const control = createDesignAgentFixtureControl(
      {
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
      },
      async (request) =>
        request.method === 'POST'
          ? successfulActivation()
          : successfulObservation(evidence),
    );

    await control.activate(SCENARIO, 'e2e-run-1');
    await assert.rejects(
      () => control.observe('lease-1'),
      /invalid design-agent fixture observation/i,
    );
  }
});

test('observation binds each provider effect id to one work identity', async () => {
  const providerEffects = [
    { workIdentity: 'work-brief', effectId: 'effect-brief' },
    { workIdentity: 'work-layout', effectId: 'effect-layout' },
  ] as const;
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) =>
      request.method === 'POST'
        ? successfulActivation()
        : successfulObservation({
            providerEffects,
          }),
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  const observation = await control.observe('lease-1');
  assert.deepEqual(observation.providerEffects, providerEffects);
});

test('observation rejects two provider effects for one work identity', async () => {
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) =>
      request.method === 'POST'
        ? successfulActivation()
        : successfulObservation({
            providerEffects: [
              { workIdentity: 'work-layout', effectId: 'effect-1' },
              { workIdentity: 'work-layout', effectId: 'effect-2' },
            ],
          }),
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  await assert.rejects(
    () => control.observe('lease-1'),
    /invalid design-agent fixture observation/i,
  );
});

test('gap-free scenarios reject vacuous or discontinuous durable history', async () => {
  for (const durableSequences of [[], [4], [4, 6]]) {
    const control = createDesignAgentFixtureControl(
      {
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
      },
      async (request) =>
        request.method === 'POST'
          ? successfulActivation()
          : successfulObservation({ durableSequences }),
    );

    await control.activate(SCENARIO, 'e2e-run-1');
    await assert.rejects(
      () => control.observe('lease-1'),
      /invalid design-agent fixture observation/i,
    );
  }
});

test('canonical evidence binds the exact receipt to actor, resource, collaboration and browser heads', async () => {
  const canonicalEvidence = [successfulCanonicalEvidence()] as const;
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) =>
      request.method === 'POST'
        ? successfulActivation()
        : successfulObservation({
            canonicalEvidence,
            durableSequences: [1, 2],
          }),
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  const observation = await control.observe('lease-1');
  assert.deepEqual(observation.canonicalEvidence, canonicalEvidence);
});

test('canonical evidence rejects actor/resource, receipt/head and browser mismatches', async () => {
  const base = successfulCanonicalEvidence();
  const mismatches = [
    { ...base, actorId: 'foreign-actor' },
    {
      ...base,
      collaborationObservation: {
        ...base.collaborationObservation,
        stateHash: HASH_B,
      },
    },
    {
      ...base,
      browserObservation: {
        ...base.browserObservation,
        serverSequence: 18,
      },
    },
  ];

  for (const evidence of mismatches) {
    const control = createDesignAgentFixtureControl(
      {
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
        CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
      },
      async (request) =>
        request.method === 'POST'
          ? successfulActivation()
          : successfulObservation({
              canonicalEvidence: [evidence],
              durableSequences: [1, 2],
            }),
    );

    await control.activate(SCENARIO, 'e2e-run-1');
    await assert.rejects(
      () => control.observe('lease-1'),
      /invalid design-agent fixture observation/i,
    );
  }
});

test('observation exposes durable audit facts without deriving them in the browser', async () => {
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) => {
      if (request.method === 'POST') return successfulActivation();
      assert.equal(
        request.url,
        'http://127.0.0.1:4311/v1/design-agent/scenarios/lease-1',
      );
      return successfulObservation({
        state: 'COMPLETED',
        providerEffects: [{ workIdentity: 'work-1', effectId: 'effect-1' }],
        canonicalEvidence: [],
        durableSequences: [1, 2, 3],
        presenceTicks: [
          {
            presenceOrdinal: 1,
            sequence: 1,
            observedRunSequence: 1,
            durable: false,
            streamClass: 'TELEMETRY',
            emittedAt: '2026-09-01T10:00:00.000Z',
          },
        ],
        checkpointIds: ['checkpoint-1'],
        terminalOutcomeCodes: ['COMMITTED'],
        auditMarkers: [
          'CANONICAL_HANDOFF_OBSERVED',
          'OVERLAY_RELEASED_AFTER_RECEIPT',
        ],
      });
    },
  );

  await control.activate(SCENARIO, 'e2e-run-1');
  assert.deepEqual(await control.observe('lease-1'), {
    schemaVersion: 1,
    scenarioId: SCENARIO,
    leaseId: 'lease-1',
    state: 'COMPLETED',
    providerEffects: [{ workIdentity: 'work-1', effectId: 'effect-1' }],
    canonicalEvidence: [],
    durableSequences: [1, 2, 3],
    presenceTicks: [
      {
        presenceOrdinal: 1,
        sequence: 1,
        observedRunSequence: 1,
        durable: false,
        streamClass: 'TELEMETRY',
        emittedAt: '2026-09-01T10:00:00.000Z',
      },
    ],
    timingEvidence: {
      heartbeats: [],
      connectionDegradedTransitions: [],
    },
    checkpointIds: ['checkpoint-1'],
    terminalOutcomeCodes: ['COMMITTED'],
    auditMarkers: [
      'CANONICAL_HANDOFF_OBSERVED',
      'OVERLAY_RELEASED_AFTER_RECEIPT',
    ],
    disabledWorkerSettlements: {
      memory: 'DISABLED',
      designToCode: 'DISABLED',
      codeToDesign: 'DISABLED',
    },
  });
});
