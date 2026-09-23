import { expect } from '@wdio/globals';

import type { DesignAgentFixtureScenarioId } from '../../harness/design-agent/fixtureControl.ts';
import {
  assertAuditMarkers,
  assertConnectionDegradedDeadline,
  assertFrozenHeartbeatSchedule,
  assertGapFreeDurableSequence,
  assertTruthfulPresence,
  createDesignAgentTestKit,
} from './_designAgentTestKit.ts';

describe('Design Agent replayable streaming and controls', () => {
  const designAgent = createDesignAgentTestKit();

  it('DA-E2E-STREAM-001 — slow provider output still paints truthful presence and 750 ms heartbeats', async () => {
    const fixture = await designAgent.activate('slow-first-token');
    const startedAt = await designAgent.startPrompt(
      'Create a design while the scripted provider delays its first semantic token.',
    );

    await designAgent.waitForStatus('Understanding request');
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.presenceTicks.length >= 3,
      'three truthful presence ticks before semantic output',
    );
    expect(observation.checkpointIds).toHaveLength(0);
    assertTruthfulPresence(observation);
    assertFrozenHeartbeatSchedule(observation);
    assertAuditMarkers(observation, ['PROVIDER_FIRST_TOKEN_STILL_PENDING']);
  });

  it('DA-E2E-STREAM-002 — semantic checkpoints arrive at scripted non-fixed cadence', async () => {
    const fixture = await designAgent.activate('semantic-checkpoint-cadence');
    await designAgent.startPrompt('Create a multi-checkpoint responsive card.');
    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.checkpointIds.length >= 3,
      'three semantic checkpoints',
    );

    expect(new Set(observation.checkpointIds).size).toBe(
      observation.checkpointIds.length,
    );
    assertAuditMarkers(observation, [
      'NON_FIXED_CHECKPOINT_CADENCE',
      'CHECKPOINTS_DEPENDENCY_CLOSED',
    ]);
  });

  const replayCases = [
    ['stream-disconnect-replay', 'STREAM_REPLAY_RESUMED_FROM_ACK'],
    ['duplicate-event', 'DUPLICATE_EVENT_IGNORED'],
    ['sequence-gap', 'SEQUENCE_GAP_RECOVERED_FROM_SNAPSHOT'],
  ] as const satisfies readonly (readonly [
    DesignAgentFixtureScenarioId,
    string,
  ])[];

  for (const [scenarioId, marker] of replayCases) {
    it(`DA-E2E-STREAM — ${scenarioId} resumes without a second provider effect`, async () => {
      const fixture = await designAgent.activate(scenarioId);
      await designAgent.startPrompt(`Exercise ${scenarioId} recovery.`);
      if (scenarioId === 'stream-disconnect-replay') {
        await designAgent.waitForStatus('CONNECTION_DEGRADED');
      }
      await designAgent.waitForStatus('Stable checkpoint');

      const observation = await designAgent.waitForObservation(
        fixture,
        (value) => value.auditMarkers.includes(marker),
        `${scenarioId} recovery audit`,
      );
      assertGapFreeDurableSequence(observation);
      expect(observation.providerEffects.length).toBeGreaterThan(0);
      if (scenarioId === 'stream-disconnect-replay') {
        assertConnectionDegradedDeadline(observation);
      }
      assertAuditMarkers(observation, [marker, 'START_NOT_REPEATED']);
    });
  }

  it('DA-E2E-CONTROL-001 — pause and resume are durable server commands', async () => {
    const fixture = await designAgent.activate('pause-resume');
    await designAgent.startPrompt(
      'Create a design that pauses at the fixture fence.',
    );
    await designAgent.click('Pause design run');
    await designAgent.waitForStatus('Paused');
    await designAgent.click('Resume design run');
    await designAgent.waitForStatus('Stable checkpoint');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('RESUME_COMMAND_APPLIED'),
      'durable pause and resume commands',
    );
    assertAuditMarkers(observation, [
      'PAUSE_COMMAND_APPLIED',
      'RESUME_COMMAND_APPLIED',
    ]);
  });

  it('DA-E2E-CONTROL-002 — steering quarantines the late superseded result', async () => {
    const fixture = await designAgent.activate('steer-quarantine-late-result');
    await designAgent.startPrompt(
      'Create a card with a quiet neutral direction.',
    );
    await designAgent.fillSteeringInstruction(
      'Use a bold high-contrast direction.',
    );
    await designAgent.click('Send steering instruction');
    await designAgent.waitForStatus('Stable checkpoint');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.auditMarkers.includes('LATE_EFFECT_QUARANTINED'),
      'quarantined superseded provider result',
    );
    assertAuditMarkers(observation, [
      'STEERED_INTENT_FENCE_ADVANCED',
      'LATE_EFFECT_QUARANTINED',
      'QUARANTINED_RESULT_NOT_PROJECTED',
    ]);
  });

  it('DA-E2E-CONTROL-003 — take-over transfers control without duplicating work', async () => {
    const fixture = await designAgent.activate('take-over');
    await designAgent.startPrompt('Create a handoff-ready fixture design.');
    await designAgent.click('Take over design run');
    await designAgent.waitForDetails('Terminal outcome\nPREVIEW_READY');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.state === 'COMPLETED',
      'take-over terminal audit',
    );
    expect(observation.providerEffects.length).toBeGreaterThan(0);
    assertAuditMarkers(observation, [
      'TAKE_OVER_APPLIED',
      'START_NOT_REPEATED',
    ]);
  });

  it('DA-E2E-CONTROL-004 — cancellation before permit leaves canonical state unchanged', async () => {
    const fixture = await designAgent.activate('cancel-before-permit');
    await designAgent.startPrompt(
      'Create a design that waits before commit permit.',
    );
    await designAgent.click('Cancel design run');
    await designAgent.click('Confirm cancel design run');
    await designAgent.waitForDetails('Terminal outcome\nCANCELLED_NO_COMMIT');

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.state === 'COMPLETED',
      'pre-permit cancellation audit',
    );
    expect(observation.canonicalEvidence).toHaveLength(0);
    assertAuditMarkers(observation, ['COMMIT_PERMIT_NEVER_ACQUIRED']);
  });

  it('DA-E2E-CONTROL-005 — cancellation after persisted commit cannot rewrite terminal truth', async () => {
    const fixture = await designAgent.activate('cancel-after-persisted-commit');
    await designAgent.startPrompt(
      'Create and persist the fixture design before cancel.',
    );
    await designAgent.waitForStatus('Commit persisted');
    await designAgent.click('Cancel design run');
    await designAgent.click('Confirm cancel design run');
    await designAgent.waitForStatus(
      'Commit persisted · cancellation arrived after commit',
    );

    const observation = await designAgent.waitForObservation(
      fixture,
      (value) => value.state === 'COMPLETED',
      'post-commit cancellation audit',
    );
    expect(observation.canonicalEvidence).toHaveLength(1);
    expect(observation.terminalOutcomeCodes).toHaveLength(1);
    assertAuditMarkers(observation, [
      'CANCEL_OBSERVED_AFTER_COMMIT',
      'EXACTLY_ONE_TERMINAL_OUTCOME',
    ]);
  });
});
