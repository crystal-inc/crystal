import { expect } from '@wdio/globals';

import type { DesignAgentFixtureScenarioId } from '../../harness/design-agent/fixtureControl.ts';
import {
  assertAuditMarkers,
  assertGapFreeDurableSequence,
  assertTruthfulPresence,
  createDesignAgentTestKit,
} from './_designAgentTestKit.ts';

describe('Design Agent prompt-to-design vertical', () => {
  const designAgent = createDesignAgentTestKit();

  it('DA-E2E-001 — prompt plus verified evidence reaches one atomic canonical commit and exact handoff', async () => {
    const fixture = await designAgent.activate('happy-vertical');
    await designAgent.selectFirstEvidence();
    const startedAt = await designAgent.startPrompt(
      'Create an accessible launch card using the attached direction evidence.',
    );

    await designAgent.waitForStatus('Understanding request');
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    await designAgent.waitForStatus('Stable checkpoint');
    await designAgent.waitForDetails('Candidate count\n1');
    await designAgent.chooseFirstCandidate();
    await designAgent.waitForStatus('Approval required');
    await designAgent.click('Approve exact transaction');
    await designAgent.waitForStatus('Committed and synced');
    await designAgent.waitForDetails('Terminal outcome\nCOMMITTED');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.state === 'COMPLETED',
      'completed happy-vertical server audit',
    );
    expect(observation.providerEffects.length).toBeGreaterThan(1);
    expect(observation.canonicalEvidence).toHaveLength(1);
    expect(observation.terminalOutcomeCodes).toEqual(['COMMITTED']);
    expect(observation.checkpointIds.length).toBeGreaterThan(0);
    assertGapFreeDurableSequence(observation);
    assertTruthfulPresence(observation);
    const canonical = observation.canonicalEvidence[0]!;
    expect(canonical.actorId).toBe(fixture.activation.actorId);
    expect(canonical.workspaceId).toBe(fixture.activation.workspaceId);
    expect(canonical.documentId).toBe(fixture.activation.documentId);
    const details = await designAgent.detailsText();
    expect(details).toContain(canonical.runId);
    expect(details).toContain(canonical.receipt.commitId);
    await designAgent.waitForAbsent('Candidate selection');
    assertAuditMarkers(observation, [
      'PARALLEL_EFFECTS_COMPLETED',
      'CHECKPOINT_PROJECTED_BEFORE_ACK',
      'EXACTLY_ONE_TERMINAL_OUTCOME',
    ]);
  });

  const profileDisabledCases = [
    ['profile-selection-needs-context', 'selection'],
    ['profile-edit-needs-context', 'edit'],
    ['profile-repair-needs-context', 'repair'],
    ['profile-redesign-needs-context', 'redesign'],
    ['profile-migrate-needs-context', 'migration'],
  ] as const satisfies readonly (readonly [
    DesignAgentFixtureScenarioId,
    string,
  ])[];

  for (const [scenarioId, requestKind] of profileDisabledCases) {
    it(`DA-E2E-PROFILE — ${requestKind} terminates NEEDS_CONTEXT before provider dispatch`, async () => {
      const fixture = await designAgent.activate(scenarioId);
      await designAgent.startPrompt(
        `Perform the fixture ${requestKind} request without hiding its targeting signals.`,
      );

      await designAgent.waitForDetails('Terminal outcome\nNEEDS_CONTEXT');
      const observation = await designAgent.waitForObservation(
        fixture,
        (value) => value.state === 'COMPLETED',
        `${requestKind} profile terminal audit`,
      );
      expect(observation.providerEffects).toHaveLength(0);
      expect(observation.canonicalEvidence).toHaveLength(0);
      expect(observation.terminalOutcomeCodes).toEqual(['NEEDS_CONTEXT']);
      assertAuditMarkers(observation, [
        'PROFILE_BLOCKED_BEFORE_PROVIDER_DISPATCH',
        'EXACTLY_ONE_TERMINAL_OUTCOME',
      ]);
    });
  }

  it('DA-E2E-SEC-001 — disabled Memory and bridge workers settle without dispatch or backlog', async () => {
    const fixture = await designAgent.activate('disabled-integrations');
    await designAgent.startPrompt(
      'Create a greenfield design with no project context.',
    );
    await designAgent.waitForStatus('Stable checkpoint');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('DISABLED_WORKERS_SETTLED'),
      'disabled worker settlements',
    );
    expect(observation.disabledWorkerSettlements).toEqual({
      memory: 'DISABLED',
      designToCode: 'DISABLED',
      codeToDesign: 'DISABLED',
    });
    assertAuditMarkers(observation, [
      'DISABLED_WORKERS_ZERO_DISPATCH',
      'DISABLED_WORKERS_ZERO_BACKLOG',
    ]);
  });

  const isolationCases = [
    ['cross-user-access-denied', 'CROSS_USER_ACCESS_DENIED'],
    ['cross-run-access-denied', 'CROSS_RUN_ACCESS_DENIED'],
    ['cross-workspace-access-denied', 'CROSS_WORKSPACE_ACCESS_DENIED'],
  ] as const satisfies readonly (readonly [
    DesignAgentFixtureScenarioId,
    string,
  ])[];

  for (const [scenarioId, denialMarker] of isolationCases) {
    it(`DA-E2E-SEC — ${scenarioId} denies stream, artifact, ACK, approval, commit and rollback access`, async () => {
      const fixture = await designAgent.activate(scenarioId);
      await designAgent.startPrompt('Create a tenant-isolated fixture design.');
      await designAgent.waitForStatus('Stable checkpoint');

      const observation = await designAgent.waitForObservation(
        fixture,
        (value) => value.auditMarkers.includes(denialMarker),
        `${scenarioId} security audit`,
      );
      assertAuditMarkers(observation, [
        denialMarker,
        'STREAM_ACCESS_DENIED',
        'ARTIFACT_ACCESS_DENIED',
        'ACK_ACCESS_DENIED',
        'APPROVAL_ACCESS_DENIED',
        'COMMIT_ACCESS_DENIED',
        'ROLLBACK_ACCESS_DENIED',
        'AUTHORIZED_RUN_UNCHANGED',
      ]);
    });
  }
});
