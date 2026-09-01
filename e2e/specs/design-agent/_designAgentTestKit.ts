import assert from 'node:assert/strict';
import { browser } from '@wdio/globals';

import {
  findAllElements,
  isRetryableElementLookupError,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../harness/core/accessibility/element.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../harness/core/wait.ts';
import {
  createDesignAgentFixtureControl,
  type DesignAgentFixtureActivationV1,
  type DesignAgentFixtureControl,
  type DesignAgentFixtureObservationV1,
  type DesignAgentFixtureScenarioId,
} from '../../harness/design-agent/fixtureControl.ts';
import { createHarness } from '../../harness/index.ts';

export interface ActiveDesignAgentFixture {
  readonly activation: DesignAgentFixtureActivationV1;
  readonly control: DesignAgentFixtureControl;
}

export interface DesignAgentTestKit {
  activate(
    scenarioId: DesignAgentFixtureScenarioId,
  ): Promise<ActiveDesignAgentFixture>;
  selectFirstEvidence(): Promise<void>;
  startPrompt(prompt: string): Promise<number>;
  click(name: string): Promise<void>;
  waitForAbsent(name: string): Promise<void>;
  chooseFirstCandidate(): Promise<void>;
  chooseFirstPartialOperation(): Promise<void>;
  fillSteeringInstruction(instruction: string): Promise<void>;
  statusText(): Promise<string>;
  detailsText(): Promise<string>;
  conflictText(): Promise<string>;
  waitForStatus(fragment: string): Promise<string>;
  waitForDetails(fragment: string): Promise<string>;
  waitForObservation(
    fixture: ActiveDesignAgentFixture,
    predicate: (observation: DesignAgentFixtureObservationV1) => boolean,
    description: string,
  ): Promise<DesignAgentFixtureObservationV1>;
}

async function uniqueText(name: string): Promise<string> {
  const harness = createHarness();
  return (
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      name,
    )
  ).getText();
}

async function readRunDetailsText(): Promise<string> {
  const harness = createHarness();
  const summary = await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Run details',
  );
  const details = await summary.$('..');
  if ((await details.getAttribute('open')) === null) {
    await harness.input.clickControl(summary);
  }
  return details.getText();
}

async function waitForNamedText(
  name: string,
  fragment: string,
): Promise<string> {
  const harness = createHarness();
  return waitUntilValue(
    async () => {
      try {
        const text = await (
          await waitForUniqueByAccessibleName(
            harness.target,
            harness.automationProfile,
            name,
          )
        ).getText();
        return observedValue(text);
      } catch (error) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (text) => text.includes(fragment),
    {
      description: `${JSON.stringify(name)} containing ${JSON.stringify(fragment)}`,
    },
  );
}

async function waitForRunDetailsText(fragment: string): Promise<string> {
  return waitUntilValue(
    async () => {
      try {
        return observedValue(await readRunDetailsText());
      } catch (error) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (text) => text.includes(fragment),
    {
      description: `${JSON.stringify('Run details')} containing ${JSON.stringify(fragment)}`,
    },
  );
}

async function firstCandidateButton(): Promise<WebdriverIO.Element> {
  const candidates = await findAllElements<WebdriverIO.Element>(
    browser,
    '[aria-label^="Select candidate "]',
  );
  if (candidates.length !== 1) {
    throw new Error(
      `Happy vertical requires exactly one advertised candidate; found ${candidates.length}`,
    );
  }
  const candidate = candidates[0];
  if (candidate === undefined) {
    throw new Error('Candidate query lost its sole result');
  }
  return candidate;
}

export function assertGapFreeDurableSequence(
  observation: DesignAgentFixtureObservationV1,
): void {
  assert.ok(
    observation.durableSequences.length >= 2,
    'gap-free durable history requires at least two observed events',
  );
  observation.durableSequences.forEach((sequence, index) => {
    if (index === 0) return;
    assert.equal(sequence, observation.durableSequences[index - 1]! + 1);
  });
}

export function assertTruthfulPresence(
  observation: DesignAgentFixtureObservationV1,
): void {
  assert.ok(
    observation.presenceTicks.length > 0,
    'presence tick audit is empty',
  );
  observation.presenceTicks.forEach((tick, index) => {
    assert.equal(tick.durable, false);
    assert.equal(tick.streamClass, 'TELEMETRY');
    assert.equal(tick.sequence, tick.observedRunSequence);
    if (index === 0) return;
    const previous = observation.presenceTicks[index - 1]!;
    const gap = Date.parse(tick.emittedAt) - Date.parse(previous.emittedAt);
    assert.equal(tick.presenceOrdinal, previous.presenceOrdinal + 1);
    assert.ok(
      gap > 0 && gap < 1_000,
      `presence gap must stay below 1,000 ms: ${previous.emittedAt} -> ${tick.emittedAt}`,
    );
  });
}

export function assertFrozenHeartbeatSchedule(
  observation: DesignAgentFixtureObservationV1,
): void {
  const heartbeats = observation.timingEvidence.heartbeats;
  assert.ok(
    heartbeats.length >= 3,
    'heartbeat schedule evidence requires at least three observed heartbeats',
  );
  heartbeats.forEach((heartbeat, index) => {
    if (index === 0) return;
    const previous = heartbeats[index - 1]!;
    assert.equal(
      Date.parse(heartbeat.scheduledAt) - Date.parse(previous.scheduledAt),
      750,
      'runtime heartbeat schedule must advance by exactly 750 ms',
    );
  });
}

export function assertConnectionDegradedDeadline(
  observation: DesignAgentFixtureObservationV1,
): void {
  const transitions = observation.timingEvidence.connectionDegradedTransitions;
  assert.ok(
    transitions.length > 0,
    'runtime-silence scenario requires a CONNECTION_DEGRADED transition',
  );
  for (const transition of transitions) {
    const silence =
      Date.parse(transition.connectionDegradedAt) -
      Date.parse(transition.silenceStartedAt);
    assert.ok(
      silence > 0 && silence <= 900,
      `CONNECTION_DEGRADED must appear within 900 ms; observed ${silence} ms`,
    );
  }
}

export function assertAuditMarkers(
  observation: DesignAgentFixtureObservationV1,
  expected: readonly string[],
): void {
  for (const marker of expected) {
    assert.ok(
      observation.auditMarkers.includes(marker),
      `missing server audit marker ${marker}`,
    );
  }
}

export function createDesignAgentTestKit(): DesignAgentTestKit {
  const harness = createHarness();

  const click = async (name: string): Promise<void> => {
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        name,
      ),
    );
  };

  const kit: DesignAgentTestKit = {
    async activate(scenarioId) {
      const control = createDesignAgentFixtureControl();
      const activation = await control.activate(
        scenarioId,
        harness.execution.runId,
      );
      await browser.url(activation.launchUrl);
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Editor shell',
      );
      await click('New task');
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Design run',
      );
      return Object.freeze({ activation, control });
    },
    async startPrompt(prompt) {
      const input = await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Design request',
      );
      await input.setValue(prompt);
      const startedAt = Date.now();
      await click('Start design run');
      return startedAt;
    },
    async selectFirstEvidence() {
      const picker = await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Add request evidence',
      );
      await picker.selectByIndex(1);
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Selected request evidence',
      );
    },
    click,
    waitForAbsent: (name) =>
      waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        name,
      ),
    async chooseFirstCandidate() {
      await harness.input.clickControl(await firstCandidateButton());
    },
    async chooseFirstPartialOperation() {
      const operations = await findAllElements<WebdriverIO.Element>(
        browser,
        '[aria-label="Candidate selection"] input[type="checkbox"]',
      );
      const operation = operations[0];
      if (operation === undefined) {
        throw new Error('Partial acceptance fixture advertised no operation');
      }
      await operation.click();
    },
    async fillSteeringInstruction(instruction) {
      const input = await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Steering instruction',
      );
      await input.setValue(instruction);
    },
    statusText: () => uniqueText('Design run activity'),
    detailsText: readRunDetailsText,
    conflictText: () => uniqueText('Conflict review'),
    waitForStatus: (fragment) =>
      waitForNamedText('Design run activity', fragment),
    waitForDetails: waitForRunDetailsText,
    waitForObservation: (fixture, predicate, description) =>
      waitUntilValue(
        async () =>
          observedValue(
            await fixture.control.observe(fixture.activation.leaseId),
          ),
        predicate,
        { description },
      ),
  };
  return Object.freeze(kit);
}
