import { browser } from '@wdio/globals';
import {
  findAllElements,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import { waitUntil } from '../../../harness/core/wait.ts';
import { createHarness } from '../../../harness/index.ts';

/** Mirrors the server's loopback-only scripted model. */
const SCRIPTED_MODEL_NAME = 'E2E scripted model';
const SCRIPTED_ANSWER = 'Done — I added the Agent Hero card.';
const SCRIPTED_FRAME = 'Agent Hero';
const SCRIPTED_CHILD = 'Agent Card';
const TURN_TIMEOUT_MS = 60_000;

const harness = createHarness();

async function named(
  name: string,
  timeout?: number,
): Promise<WebdriverIO.Element> {
  return waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    name,
    timeout === undefined ? {} : { timeout },
  );
}

async function chatText(): Promise<string> {
  return (await named('AI conversation')).getText();
}

async function chatElement(selector: string): Promise<WebdriverIO.Element> {
  const matches = await findAllElements<WebdriverIO.Element>(
    browser,
    `section[aria-label="AI conversation"] ${selector}`,
  );
  if (matches.length !== 1)
    throw new Error(
      `Expected one chat element ${selector}, found ${matches.length}`,
    );
  return matches[0]!;
}

async function toolCardLabels(): Promise<readonly string[]> {
  const cards = await findAllElements<WebdriverIO.Element>(
    browser,
    'section[aria-label="AI conversation"] details[aria-label]',
  );
  const labels: string[] = [];
  for (const card of cards)
    labels.push((await card.getAttribute('aria-label')) ?? '');
  return labels;
}

async function layerAbsent(): Promise<void> {
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    SCRIPTED_FRAME,
    { timeout: 30_000 },
  );
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    SCRIPTED_CHILD,
    { timeout: 30_000 },
  );
}

describe('editor agent — durable turn Undo', () => {
  it('AGENT-TURN-001 — streams a design and undoes its layers after reload and in another tab', async () => {
    await harness.app.prepareScenario('empty');
    await harness.editor.setPanels('open');

    await harness.input.clickControl(await named('New task'));
    await named('AI conversation');
    await waitUntil(
      async () =>
        (
          await browser
            .$('section[aria-label="AI conversation"] [aria-label="AI model"]')
            .getText()
        ).includes(SCRIPTED_MODEL_NAME),
      {
        description: `the composer picked ${SCRIPTED_MODEL_NAME}`,
        timeout: 30_000,
      },
    );

    await harness.input.clickControl(
      await chatElement('textarea[aria-label="Ask AI"]'),
    );
    await harness.input.keyboard.type('Add a card');
    await harness.input.clickControl(
      await chatElement('button[aria-label="Send"]'),
    );

    await waitUntil(async () => (await chatText()).includes('Add a card'), {
      description: 'sent message in the chat',
      timeout: TURN_TIMEOUT_MS,
    });
    await waitUntil(
      async () =>
        (await toolCardLabels()).some((label) => label.startsWith('Editing')),
      {
        description: 'an edit tool card',
        timeout: TURN_TIMEOUT_MS,
      },
    );
    await waitUntil(async () => (await chatText()).includes(SCRIPTED_ANSWER), {
      description: 'agent answer',
      timeout: TURN_TIMEOUT_MS,
    });
    await harness.editor.selectLayerPath([SCRIPTED_FRAME, SCRIPTED_CHILD]);
    await harness.editor.waitForSelectedNames([SCRIPTED_CHILD]);
    await named('Undo turn', TURN_TIMEOUT_MS);
    await named('Response complete', TURN_TIMEOUT_MS);
    const completedRunTime = (
      await (await chatElement('[role="timer"]')).getText()
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!/^Worked for (?:\d+s|\d+m \d+s)$/.test(completedRunTime))
      throw new Error(
        `Expected a completed run timer, got: ${completedRunTime}`,
      );
    const activities = await findAllElements<WebdriverIO.Element>(
      browser,
      'section[aria-label="AI conversation"] details[aria-label="Activity"]',
    );
    if (activities.length === 0)
      throw new Error('Expected completed tool activity to be folded');
    for (const activity of activities)
      if ((await activity.getAttribute('open')) !== null)
        throw new Error('Completed activity should initially be folded');
    const activitySummaries = await findAllElements<WebdriverIO.Element>(
      browser,
      'section[aria-label="AI conversation"] details[aria-label="Activity"] > summary',
    );
    await harness.input.clickControl(activitySummaries[0]!);
    if ((await activities[0]!.getAttribute('open')) === null)
      throw new Error('Completed activity did not expand');

    const workspaceUrl = await browser.getUrl();
    await browser.refresh();
    await named('New task');
    await harness.input.clickControl(await named('Add a card'));
    await named('Undo turn', TURN_TIMEOUT_MS);
    await named('Response complete', TURN_TIMEOUT_MS);
    const replayedRunTime = (
      await (await chatElement('[role="timer"]')).getText()
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (replayedRunTime !== completedRunTime)
      throw new Error(
        `Run timer changed after reload: ${completedRunTime} → ${replayedRunTime}`,
      );
    await harness.editor.selectLayerPath([SCRIPTED_FRAME, SCRIPTED_CHILD]);

    const first = await harness.app.session.contexts.current();
    let second: string | null = null;
    try {
      second = await harness.app.session.contexts.openIndependent();
      await browser.url(workspaceUrl);
      await named('New task');
      await harness.input.clickControl(await named('Add a card'));
      await named('Undo turn', TURN_TIMEOUT_MS);

      await harness.app.session.contexts.switchTo(first);
      await harness.input.clickControl(
        await named('Undo turn', TURN_TIMEOUT_MS),
      );
      await layerAbsent();

      await harness.app.session.contexts.switchTo(second);
      await layerAbsent();
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Undo turn',
        { timeout: 30_000 },
      );
    } finally {
      if (second !== null) {
        try {
          await harness.app.session.contexts.switchTo(second);
          await harness.app.session.contexts.closeCurrent();
          await harness.app.session.contexts.switchTo(first);
        } catch {
          // Preserve the product assertion or driver failure.
        }
      }
    }
  });
});
