import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browser } from '@wdio/globals';

import { artifactPath } from '../../../config/paths.ts';
import { createHarness } from '../../../harness/index.ts';
import {
  assertVisibleNativeDocument,
  isCurrentScenePresented,
  readLiveRunConfiguration,
} from '../../../harness/design-agent/liveRunConfiguration.ts';
import {
  readLiveNativeDocument,
  readLiveNativePresentation,
} from '../../../harness/design-agent/liveNativeObservation.ts';

const configuration = readLiveRunConfiguration(process.env);

describe('Real provider: dashboard prompt to native document', () => {
  const harness = createHarness();
  let scenario = '';
  let enteredEditor = false;
  const outputDirectory = artifactPath(harness.execution, 'live-ai');

  async function click(selector: string): Promise<void> {
    const control = await browser.$(selector);
    await control.waitForDisplayed({ timeout: 20_000 });
    await control.waitForEnabled({ timeout: 20_000 });
    await harness.input.clickControl({ elementId: await control.elementId });
  }

  async function observe(stage: string): Promise<void> {
    await mkdir(outputDirectory, { recursive: true });
    const document = await readLiveNativeDocument();
    const presentation = await readLiveNativePresentation();
    await writeFile(
      `${outputDirectory}/${scenario}-${stage}.json`,
      JSON.stringify(
        { document, presentation, observedAt: new Date().toISOString() },
        null,
        2,
      ),
    );
    // This captures the real review image and controls, not proof of Metal paint.
    await browser.saveScreenshot(
      `${outputDirectory}/${scenario}-${stage}-webview.png`,
    );
  }

  async function openDashboard(): Promise<void> {
    await browser.url(configuration.appOrigin);
    await browser.waitUntil(
      async () =>
        (await browser.$('[aria-label="Ask Crystal"]').isDisplayed()) ||
        (await browser.$('a=Continue to sign in').isDisplayed()),
      {
        timeout: 30_000,
        timeoutMsg: 'The normal dashboard or sign-in entry did not appear.',
      },
    );
    if (await browser.$('a=Continue to sign in').isDisplayed()) {
      await browser.$('a=Continue to sign in').click();
      const login = await browser.$('input[name="login"]');
      await login.waitForDisplayed({ timeout: 20_000 });
      assert.equal(
        new URL(await browser.getUrl()).origin,
        configuration.authOrigin,
        'Credentials may only be entered at the configured test identity provider.',
      );
      await login.setValue(configuration.login);
      await browser
        .$('input[name="password"]')
        .setValue(configuration.password);
      await browser.$('button[type="submit"]').click();
    }
    await browser
      .$('[aria-label="Ask Crystal"]')
      .waitForDisplayed({ timeout: 30_000 });
    assert.equal(
      new URL(await browser.getUrl()).origin,
      configuration.appOrigin,
    );
    assertVisibleNativeDocument(await readLiveNativeDocument());
  }

  async function start(prompt: string): Promise<void> {
    await openDashboard();
    await browser.$('[aria-label="Ask Crystal"]').setValue(prompt);
    await click('[aria-label="Generate design"]');
    await browser
      .$('[aria-label="Editor shell"]')
      .waitForDisplayed({ timeout: 30_000 });
    enteredEditor = true;
    assertVisibleNativeDocument(await readLiveNativeDocument());
  }

  async function commit(prompt: string): Promise<void> {
    await start(prompt);
    const preview = await browser.$(
      'img[alt="Proposed design before approval"]',
    );
    await preview.waitForDisplayed({ timeout: 120_000 });
    await browser.waitUntil(
      async () =>
        browser.execute(
          (element: HTMLElement) =>
            element instanceof HTMLImageElement &&
            element.complete &&
            element.naturalWidth > 0 &&
            element.naturalHeight > 0,
          preview,
        ),
      {
        timeout: 10_000,
        timeoutMsg: 'The materialized proposal image did not finish loading.',
      },
    );
    assertVisibleNativeDocument(await readLiveNativeDocument());
    await observe('review');
    // No synthetic acknowledgement of manual requirements: the actual review
    // must independently make this exact approval available.
    const approval = await browser.$(
      '[aria-label="Approve exact transaction"]',
    );
    assert.equal(
      await browser.execute((element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          rect.top >= 0 &&
          rect.bottom <= window.innerHeight
        );
      }, approval),
      true,
      'The primary review action must stay visible without scrolling through technical checks.',
    );
    await click('[aria-label="Approve exact transaction"]');
    await browser.waitUntil(
      async () =>
        (
          await browser.$('[aria-label="Design run activity"]').getText()
        ).includes('Committed and synced'),
      {
        timeout: 60_000,
        timeoutMsg:
          'The persisted result did not reach actual canonical native presentation.',
      },
    );
    await browser.waitUntil(
      async () => isCurrentScenePresented(await readLiveNativePresentation()),
      {
        timeout: 10_000,
        timeoutMsg:
          'The current native scene has no actual presentation receipt.',
      },
    );
    assertVisibleNativeDocument(await readLiveNativeDocument());
    await observe('committed');
  }

  beforeEach(async function () {
    scenario =
      this.currentTest?.title.split(' — ')[0]?.toLowerCase() ?? 'unknown';
    enteredEditor = false;
  });

  afterEach(async function () {
    if (this.currentTest?.state !== 'failed' || !enteredEditor) return;
    // Observations and best-effort cancellation never replace the original failure.
    await observe('failure').catch(() => undefined);
    try {
      const cancel = await browser.$('[aria-label="Cancel design run"]');
      if ((await cancel.isDisplayed()) && (await cancel.isEnabled())) {
        await click('[aria-label="Cancel design run"]');
        await click('button=Confirm cancel design run');
      }
    } catch {
      /* Preserve the first failure and leave the run available for inspection. */
    }
  });

  it('LIVE-AI-001 — a simple prompt produces a reviewed and presented native document', async () => {
    await commit(configuration.simplePrompt);
  });

  it('LIVE-AI-002 — a composed design reaches review and canonical native presentation', async () => {
    await commit(configuration.complexPrompt);
  });

  it('LIVE-AI-003 — cancelling a real run leaves the document uncommitted', async () => {
    await start(configuration.complexPrompt);
    await click('[aria-label="Cancel design run"]');
    await click('button=Confirm cancel design run');
    await browser.waitUntil(
      async () =>
        (
          await browser.$('[aria-label="Design run activity"]').getText()
        ).includes('Cancelled before canonical commit'),
      {
        timeout: 30_000,
        timeoutMsg:
          'The real run did not acknowledge cancellation before commit.',
      },
    );
    assert.equal(
      await browser.$('[aria-label="Approve exact transaction"]').isDisplayed(),
      false,
    );
    await observe('cancelled');
  });
});
