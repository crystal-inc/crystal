import { browser } from '@wdio/globals';
import {
  findAllElements,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import { waitUntil } from '../../../harness/core/wait.ts';
import { createHarness } from '../../../harness/index.ts';

/** Mirrors the server's loopback-only scripted model. */
const SCRIPTED_MODEL_NAME = 'Skrypt E2E';
const SCRIPTED_ANSWER = 'Gotowe — dodałem kartę Agent Hero.';
const SCRIPTED_FRAME = 'Agent Hero';
const SCRIPTED_CHILD = 'Agent Card';
const TURN_TIMEOUT_MS = 60_000;

const harness = createHarness();

async function named(name: string, timeout?: number): Promise<WebdriverIO.Element> {
  return waitForUniqueByAccessibleName(harness.target, harness.automationProfile, name, timeout === undefined ? {} : { timeout });
}

async function chatText(): Promise<string> {
  return (await named('AI conversation')).getText();
}

async function composerControl(selector: string): Promise<WebdriverIO.Element> {
  const matches = await findAllElements<WebdriverIO.Element>(browser, `section[aria-label="AI conversation"] ${selector}`);
  if (matches.length !== 1) throw new Error(`Expected one chat control ${selector}, found ${matches.length}`);
  return matches[0]!;
}

async function toolCardLabels(): Promise<readonly string[]> {
  const cards = await findAllElements<WebdriverIO.Element>(browser, 'section[aria-label="AI conversation"] details[aria-label]');
  const labels: string[] = [];
  for (const card of cards) labels.push((await card.getAttribute('aria-label')) ?? '');
  return labels;
}

async function layerAbsent(): Promise<void> {
  await waitForAbsentByAccessibleName(harness.target, harness.automationProfile, SCRIPTED_FRAME, { timeout: 30_000 });
  await waitForAbsentByAccessibleName(harness.target, harness.automationProfile, SCRIPTED_CHILD, { timeout: 30_000 });
}

describe('editor agent — durable turn Undo', () => {
  it('AGENT-TURN-001 — streams a design and undoes its layers after reload and in another tab', async () => {
    await harness.app.prepareScenario('empty');
    await harness.editor.setPanels('open');

    await harness.input.clickControl(await named('New task'));
    await named('AI conversation');
    await waitUntil(async () => (await browser.$('section[aria-label="AI conversation"] [aria-label="AI model"]').getText()).includes(SCRIPTED_MODEL_NAME), {
      description: `the composer picked ${SCRIPTED_MODEL_NAME}`, timeout: 30_000,
    });

    await harness.input.clickControl(await composerControl('textarea[aria-label="Ask AI"]'));
    await harness.input.keyboard.type('Dodaj kartę');
    await harness.input.clickControl(await composerControl('button[aria-label="Send"]'));

    await waitUntil(async () => (await chatText()).includes('Dodaj kartę'), { description: 'sent message in the chat', timeout: TURN_TIMEOUT_MS });
    await waitUntil(async () => (await toolCardLabels()).some((label) => label.startsWith('Edycja')), {
      description: 'an edit tool card', timeout: TURN_TIMEOUT_MS,
    });
    await waitUntil(async () => (await chatText()).includes(SCRIPTED_ANSWER), { description: 'agent answer', timeout: TURN_TIMEOUT_MS });
    await harness.editor.selectLayerPath([SCRIPTED_FRAME, SCRIPTED_CHILD]);
    await harness.editor.waitForSelectedNames([SCRIPTED_CHILD]);
    await named('Cofnij turę', TURN_TIMEOUT_MS);

    const workspaceUrl = await browser.getUrl();
    await browser.refresh();
    await named('New task');
    await harness.input.clickControl(await named('Dodaj kartę'));
    await named('Cofnij turę', TURN_TIMEOUT_MS);
    await harness.editor.selectLayerPath([SCRIPTED_FRAME, SCRIPTED_CHILD]);

    const first = await harness.app.session.contexts.current();
    let second: string | null = null;
    try {
      second = await harness.app.session.contexts.openIndependent();
      await browser.url(workspaceUrl);
      await named('New task');
      await harness.input.clickControl(await named('Dodaj kartę'));
      await named('Cofnij turę', TURN_TIMEOUT_MS);

      await harness.app.session.contexts.switchTo(first);
      await harness.input.clickControl(await named('Cofnij turę', TURN_TIMEOUT_MS));
      await layerAbsent();

      await harness.app.session.contexts.switchTo(second);
      await layerAbsent();
      await waitForAbsentByAccessibleName(harness.target, harness.automationProfile, 'Cofnij turę', { timeout: 30_000 });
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
