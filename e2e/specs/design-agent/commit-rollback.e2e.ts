import { expect } from '@wdio/globals';

import type { DesignAgentFixtureScenarioId } from '../../harness/design-agent/fixtureControl.ts';
import {
  assertAuditMarkers,
  createDesignAgentTestKit,
} from './_designAgentTestKit.ts';

describe('Design Agent decision, durability and rollback matrix', () => {
  const designAgent = createDesignAgentTestKit();

  const terminalCases = [
    ['validator-timeout', 'FAILED_NO_COMMIT', 'VALIDATOR_TIMEOUT_MEASURED'],
    ['validator-missing', 'FAILED_NO_COMMIT', 'VALIDATOR_RESULT_MISSING'],
    ['validator-error', 'FAILED_NO_COMMIT', 'VALIDATOR_ERROR_RECORDED'],
    ['repair-ineligible', 'FAILED_NO_COMMIT', 'REPAIR_NOT_ELIGIBLE'],
    ['repair-exhausted', 'FAILED_NO_COMMIT', 'REPAIR_BUDGET_EXHAUSTED'],
    ['portfolio-zero', 'ABSTAINED', 'ZERO_VALID_CANDIDATES'],
    ['portfolio-one', 'PREVIEW_READY', 'ONE_VALID_CANDIDATE'],
    ['portfolio-many', 'PREVIEW_READY', 'MULTIPLE_VALID_CANDIDATES'],
  ] as const satisfies readonly (readonly [
    DesignAgentFixtureScenarioId,
    string,
    string,
  ])[];

  for (const [scenarioId, outcome, marker] of terminalCases) {
    it(`DA-E2E-DECISION — ${scenarioId} emits exactly one ${outcome} outcome`, async () => {
      const fixture = await designAgent.activate(scenarioId);
      await designAgent.startPrompt(
        `Exercise the ${scenarioId} decision path.`,
      );
      await designAgent.waitForDetails(`Terminal outcome\n${outcome}`);

      const observation = await designAgent.waitForObservation(
        fixture,
        (value) => value.state === 'COMPLETED',
        `${scenarioId} terminal audit`,
      );
      expect(observation.terminalOutcomeCodes).toEqual([outcome]);
      expect(observation.canonicalEvidence).toHaveLength(0);
      assertAuditMarkers(observation, [marker, 'EXACTLY_ONE_TERMINAL_OUTCOME']);
    });
  }

  it('DA-E2E-DECISION-009 — partial acceptance closes dependencies before approval', async () => {
    const fixture = await designAgent.activate('partial-acceptance');
    await designAgent.startPrompt(
      'Create a fixture candidate with dependent operations.',
    );
    await designAgent.waitForStatus('Candidate selection');
    await designAgent.chooseFirstPartialOperation();
    await designAgent.click('Accept selected operations');
    await designAgent.waitForStatus('Approval required');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('PARTIAL_PATCH_HASH_BOUND'),
      'dependency-closed partial acceptance',
    );
    assertAuditMarkers(observation, [
      'PARTIAL_DEPENDENCY_CLOSURE_VERIFIED',
      'PARTIAL_PATCH_HASH_BOUND',
    ]);
  });

  const approvalCases = [
    ['approval-expired', 'APPROVAL_EXPIRED'],
    ['approval-revoked', 'APPROVAL_REVOKED'],
    ['approval-changed', 'APPROVAL_BINDING_CHANGED'],
  ] as const satisfies readonly (readonly [
    DesignAgentFixtureScenarioId,
    string,
  ])[];

  for (const [scenarioId, marker] of approvalCases) {
    it(`DA-E2E-APPROVAL — ${scenarioId} cannot acquire a commit permit`, async () => {
      const fixture = await designAgent.activate(scenarioId);
      await designAgent.startPrompt(`Exercise ${scenarioId}.`);
      await designAgent.waitForStatus('Approval required');
      await designAgent.click('Approve exact transaction');
      await designAgent.waitForStatus('Approval required');

      const observation = await designAgent.waitForObservation(
        fixture,
        (value) => value.auditMarkers.includes(marker),
        `${scenarioId} approval audit`,
      );
      expect(observation.canonicalEvidence).toHaveLength(0);
      assertAuditMarkers(observation, [marker, 'COMMIT_PERMIT_NOT_ACQUIRED']);
    });
  }

  it('DA-E2E-REBASE-001 — disjoint rebase requires full rereview before commit', async () => {
    const fixture = await designAgent.activate('safe-rebase-rereview');
    await designAgent.startPrompt(
      'Create a design while a disjoint human edit arrives.',
    );
    await designAgent.waitForStatus('Rebasing');
    await designAgent.waitForStatus('Candidate selection');
    await designAgent.chooseFirstCandidate();
    await designAgent.waitForStatus('Approval required');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('FULL_REREVIEW_REQUIRED'),
      'safe rebase rereview audit',
    );
    assertAuditMarkers(observation, [
      'DISJOINT_REBASE_APPLIED',
      'STALE_APPROVAL_INVALIDATED',
      'FULL_REREVIEW_REQUIRED',
    ]);
  });

  it('DA-E2E-REBASE-002 — semantic overlap opens a visible conflict without commit', async () => {
    const fixture = await designAgent.activate('semantic-conflict');
    await designAgent.startPrompt(
      'Create a design overlapping the scripted human edit.',
    );
    expect(await designAgent.waitForStatus('Conflict')).toContain('Conflict');
    expect(await designAgent.conflictText()).toContain('Overlap');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('SEMANTIC_CONFLICT_OPENED'),
      'semantic conflict audit',
    );
    expect(observation.canonicalEvidence).toHaveLength(0);
  });

  const recoveryCases = [
    ['lost-commit-response', 'LOST_RESPONSE_RECOVERED_BY_RECEIPT'],
    [
      'crash-after-commit-before-projection',
      'POST_COMMIT_CRASH_RECOVERED_BY_RECEIPT',
    ],
    ['outbox-recovery', 'OUTBOX_DELIVERY_RECOVERED'],
  ] as const satisfies readonly (readonly [
    DesignAgentFixtureScenarioId,
    string,
  ])[];

  for (const [scenarioId, recoveryMarker] of recoveryCases) {
    it(`DA-E2E-DURABILITY — ${scenarioId} reconciles one persisted transaction`, async () => {
      const fixture = await designAgent.activate(scenarioId);
      await designAgent.startPrompt(`Commit through ${scenarioId}.`);
      await designAgent.waitForStatus('Committed and synced');

      const observation = await designAgent.waitForObservation(
        fixture,
        (value) => value.state === 'COMPLETED',
        `${scenarioId} recovery audit`,
      );
      expect(observation.canonicalEvidence).toHaveLength(1);
      expect(observation.terminalOutcomeCodes).toHaveLength(1);
      const canonical = observation.canonicalEvidence[0]!;
      expect(await designAgent.detailsText()).toContain(
        canonical.receipt.commitId,
      );
      assertAuditMarkers(observation, [
        recoveryMarker,
        'EXACTLY_ONE_TERMINAL_OUTCOME',
      ]);
    });
  }

  it('DA-E2E-ROLLBACK-001 — rollback preserves later human edits', async () => {
    const fixture = await designAgent.activate('rollback-preserve-human-edits');
    await designAgent.startPrompt(
      'Commit the fixture design, then preserve the later edit.',
    );
    await designAgent.waitForStatus('Committed and synced');
    await designAgent.click('Request rollback review');
    await designAgent.click('Confirm request rollback review');
    await designAgent.waitForStatus('Rollback committed');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) =>
        value.auditMarkers.includes('ROLLBACK_PRESERVED_LATER_HUMAN_EDIT'),
      'causal rollback audit',
    );
    expect(observation.canonicalEvidence).toHaveLength(2);
    assertAuditMarkers(observation, [
      'ROLLBACK_COMMITTED',
      'ROLLBACK_PRESERVED_LATER_HUMAN_EDIT',
    ]);
  });

  it('DA-E2E-ROLLBACK-002 — rollback conflict remains visible and non-destructive', async () => {
    const fixture = await designAgent.activate('rollback-conflict');
    await designAgent.startPrompt(
      'Commit the fixture design, then exercise rollback conflict.',
    );
    await designAgent.waitForStatus('Committed and synced');
    await designAgent.click('Request rollback review');
    await designAgent.click('Confirm request rollback review');
    await designAgent.waitForStatus('Rollback conflict');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('ROLLBACK_CONFLICT_OPENED'),
      'rollback conflict audit',
    );
    expect(observation.canonicalEvidence).toHaveLength(1);
    assertAuditMarkers(observation, [
      'ROLLBACK_CONFLICT_OPENED',
      'LATER_HUMAN_EDIT_UNCHANGED',
    ]);
  });
});
