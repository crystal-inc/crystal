import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createDesignAgentFixtureControl,
  type DesignAgentFixtureScenarioId,
} from '../../../harness/design-agent/fixtureControl.ts';

const SCENARIO =
  'happy-vertical' as const satisfies DesignAgentFixtureScenarioId;

function successfulActivation() {
  return new Response(
    JSON.stringify({
      schemaVersion: 1,
      scenarioId: SCENARIO,
      leaseId: 'lease-1',
      launchUrl: 'http://127.0.0.1:4312/auth/oidc/start?fixtureLeaseId=lease-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    }),
    { status: 201, headers: { 'content-type': 'application/json' } },
  );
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

test('observation exposes durable audit facts without deriving them in the browser', async () => {
  const control = createDesignAgentFixtureControl(
    {
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL: 'http://127.0.0.1:4311',
      CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN: 'fixture-token',
    },
    async (request) => {
      assert.equal(
        request.url,
        'http://127.0.0.1:4311/v1/design-agent/scenarios/lease-1',
      );
      return new Response(
        JSON.stringify({
          schemaVersion: 1,
          scenarioId: SCENARIO,
          leaseId: 'lease-1',
          state: 'COMPLETED',
          providerEffectIdentities: ['effect-1'],
          canonicalTransactionIds: ['transaction-1'],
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
          disabledWorkerSettlements: {
            memory: 'DISABLED',
            designToCode: 'DISABLED',
            codeToDesign: 'DISABLED',
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    },
  );

  assert.deepEqual(await control.observe('lease-1'), {
    schemaVersion: 1,
    scenarioId: SCENARIO,
    leaseId: 'lease-1',
    state: 'COMPLETED',
    providerEffectIdentities: ['effect-1'],
    canonicalTransactionIds: ['transaction-1'],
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
    disabledWorkerSettlements: {
      memory: 'DISABLED',
      designToCode: 'DISABLED',
      codeToDesign: 'DISABLED',
    },
  });
});
