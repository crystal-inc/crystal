import assert from 'node:assert/strict';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { browser } from '@wdio/globals';
import type {} from '@wdio/tauri-service';
import { artifactPath } from '../../../config/paths.ts';
import { createHarness } from '../../../harness/index.ts';
import {
  assertVisibleNativeDocument,
  isCurrentScenePresented,
  isNewScenePresentedAfterReload,
  readLiveRunConfiguration,
} from '../../../harness/design-agent/liveRunConfiguration.ts';
import {
  readLiveNativeCanvasPng,
  readLiveNativeDocument,
  readLiveNativePresentation,
} from '../../../harness/design-agent/liveNativeObservation.ts';
import {
  assertLiveCompletion,
  assertPersistedLiveLayers,
  evidenceObject,
} from '../../../harness/design-agent/liveRunEvidence.ts';
import {
  readLiveRunSnapshot,
  readLiveUiEvidence,
} from '../../../harness/design-agent/liveRunObservation.ts';
import { assertNativeCanvasContent } from '../../../harness/design-agent/liveNativePixels.ts';
import { isLiveConversationCompleted } from '../../../harness/design-agent/liveConversationEvidence.ts';

const configuration = readLiveRunConfiguration(process.env);
const RUN_TIMEOUT_MS = 8 * 60_000;

describe('Real provider: AI conversation to saved native canvas', function () {
  this.timeout(RUN_TIMEOUT_MS + 120_000);
  const harness = createHarness();
  const outputDirectory = artifactPath(harness.execution, 'live-ai');
  let scenario = '';
  let documentId: string | null = null;
  let runId: string | null = null;
  let latestSnapshot: Record<string, unknown> | null = null;
  let delegated = false;
  let lastSequence: unknown = null;
  let emptyNativePng: Buffer | null = null;
  let savedNativePng: Buffer | null = null;

  async function click(selector: string): Promise<void> {
    let control: WebdriverIO.Element | undefined;
    await browser.waitUntil(
      async () => {
        const candidate = await browser.$(selector);
        if (!(await candidate.isDisplayed()) || !(await candidate.isEnabled()))
          return false;
        control = await candidate.getElement();
        return true;
      },
      {
        timeout: 30_000,
        interval: 100,
        timeoutMsg: `The control ${selector} did not become actionable`,
      },
    );
    assert.ok(control);
    await harness.input.clickControl(control);
  }

  async function observe(
    stage: string,
  ): Promise<Awaited<ReturnType<typeof readLiveUiEvidence>>> {
    const ui = await readLiveUiEvidence();
    const observation = {
      stage,
      documentId,
      runId,
      snapshot: latestSnapshot,
      ui,
      document: await readLiveNativeDocument(),
      presentation: await readLiveNativePresentation(),
      observedAt: new Date().toISOString(),
    };
    await writeFile(
      `${outputDirectory}/${scenario}-${stage}.json`,
      JSON.stringify(observation, null, 2),
    );
    await browser.saveScreenshot(
      `${outputDirectory}/${scenario}-${stage}-webview.png`,
    );
    if (stage === 'before-submit') {
      assert.equal(
        ui.layers.length,
        0,
        'The native baseline must precede all generated nodes',
      );
      emptyNativePng = await readLiveNativeCanvasPng();
      await writeFile(
        `${outputDirectory}/${scenario}-${stage}-native.png`,
        emptyNativePng,
      );
    }
    if (stage === 'saved' || stage === 'reloaded') {
      assert.ok(emptyNativePng, 'The empty native baseline must exist');
      if (stage === 'reloaded')
        assert.ok(
          savedNativePng,
          'Saved native pixels must exist before reload',
        );
      const nativePng = await readLiveNativeCanvasPng();
      await writeFile(
        `${outputDirectory}/${scenario}-${stage}-native.png`,
        nativePng,
      );
      const proof =
        stage === 'saved'
          ? assertNativeCanvasContent(emptyNativePng, nativePng)
          : assertNativeCanvasContent(
              emptyNativePng,
              savedNativePng!,
              nativePng,
            );
      await writeFile(
        `${outputDirectory}/${scenario}-${stage}-native-proof.json`,
        JSON.stringify(proof, null, 2),
      );
      if (stage === 'saved') savedNativePng = nativePng;
    }
    return ui;
  }

  async function openWorkspace(): Promise<void> {
    // This scenario stays in the native main window through OIDC navigation.
    // Pin it explicitly so the service does not poll its privileged focus IPC
    // on the identity provider, which deliberately has no native permissions.
    await browser.tauri.switchWindow('main');
    await browser.url(configuration.appOrigin);
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          Array.from(document.querySelectorAll('button, a')).some(
            (control) =>
              ['New workspace', 'Continue to sign in'].includes(
                control.textContent?.trim() ?? '',
              ) && control.getClientRects().length > 0,
          ),
        ),
      {
        timeout: 30_000,
        timeoutMsg: 'The normal dashboard or sign-in entry did not appear.',
      },
    );
    if (
      await browser.execute(() =>
        Array.from(document.querySelectorAll('a')).some(
          (link) => link.textContent?.trim() === 'Continue to sign in',
        ),
      )
    ) {
      // A full-page navigation destroys the native pointer IPC callback in the
      // old WebView. WebDriver owns navigation completion across that boundary.
      await browser.$('a=Continue to sign in').click();
      const login = await browser.$('input[name="login"]');
      await login.waitForDisplayed({ timeout: 30_000 });
      assert.equal(
        new URL(await browser.getUrl()).origin,
        configuration.authOrigin,
        'Credentials may only be entered at the configured local identity provider.',
      );
      await login.setValue(configuration.login, { mask: true });
      await browser
        .$('input[name="password"]')
        .setValue(configuration.password, { mask: true });
      await browser.$('button[type="submit"]').click();
    }
    await click('button=New workspace');
    await browser
      .$('[aria-label="Editor tools"]')
      .waitForDisplayed({ timeout: 30_000 });
    await browser.waitUntil(
      async () => {
        const failure = await browser.execute(() => {
          const text = document.body.innerText;
          const start = text.indexOf('Canvas renderer unavailable');
          return start < 0 ? null : text.slice(start, start + 600);
        });
        assert.equal(
          failure,
          null,
          `The native canvas must start before submitting paid work: ${failure}`,
        );
        return isCurrentScenePresented(await readLiveNativePresentation());
      },
      {
        timeout: 30_000,
        interval: 500,
        timeoutMsg: 'The native editor did not present its initial scene',
      },
    );
    const pathname = new URL(await browser.getUrl()).pathname;
    const identity = /^\/editor\/([^/]+)/.exec(pathname)?.[1];
    assert.ok(identity, 'New workspace must navigate to its actual document');
    documentId = decodeURIComponent(identity);
    assert.equal(
      new URL(await browser.getUrl()).origin,
      configuration.appOrigin,
    );
    assertVisibleNativeDocument(await readLiveNativeDocument());
    if (
      !(await browser.execute(
        () =>
          document.querySelector('[data-canvas-accessibility-root]') !== null,
      ))
    ) {
      // The ordinary app defaults the optional screen-reader projection off;
      // enable it through its user preference so node evidence is observable.
      await click('[aria-label="Show canvas settings"]');
      await click('button=Preferences');
      await click('label=Adapt canvas for screen readers');
      await browser
        .$('[data-canvas-accessibility-root]')
        .waitForExist({ timeout: 10_000 });
      await click('[aria-label="Hide canvas settings"]');
    }
    if (!(await browser.$('textarea[aria-label="Ask AI"]').isDisplayed()))
      await click('[aria-label="Crystal"]');
    await click('[aria-label="Design approval mode"]');
    await click('[role="option"]*=Full');
    assert.match(
      await browser.$('[aria-label="Design approval mode"]').getText(),
      /Full/,
    );
  }

  async function start(prompt: string): Promise<void> {
    await openWorkspace();
    await browser.$('textarea[aria-label="Ask AI"]').setValue(prompt);
    await observe('before-submit');
    await click('[aria-label="Send"]');
    console.info(
      '[LIVE-AI]',
      JSON.stringify({ scenario, documentId, phase: 'submitted', prompt }),
    );
  }

  async function pollSnapshot(): Promise<boolean> {
    assert.ok(documentId);
    const ui = await readLiveUiEvidence();
    delegated ||= ui.delegationCount > 0;
    const snapshot = await readLiveRunSnapshot(documentId, runId);
    if (snapshot === null) return false;
    latestSnapshot = snapshot;
    assert.equal(typeof snapshot.runId, 'string');
    runId = String(snapshot.runId);
    if (snapshot.snapshotSequence !== lastSequence) {
      lastSequence = snapshot.snapshotSequence;
      const progress = {
        scenario,
        documentId,
        runId,
        sequence: snapshot.snapshotSequence,
        status: snapshot.status,
        outcome: snapshot.outcome,
        delegated,
        observedAt: new Date().toISOString(),
      };
      await appendFile(
        `${outputDirectory}/${scenario}-progress.jsonl`,
        `${JSON.stringify(progress)}\n`,
      );
      console.info('[LIVE-AI]', JSON.stringify(progress));
    }
    return snapshot.outcome !== null;
  }

  async function fitNativeContent(): Promise<void> {
    await click('[aria-controls="zoom-panel"]');
    await click('button=Fit canvas');
    await click('[aria-controls="zoom-panel"]');
    // Normal viewport controls only. Native readbacks cannot flush or fabricate
    // a frame; wait until real content is presented and its pixels are available.
    let lastPixels: Buffer | null = null;
    await browser
      .waitUntil(
        async () => {
          if (!isCurrentScenePresented(await readLiveNativePresentation()))
            return false;
          assert.ok(emptyNativePng);
          const pixels = await readLiveNativeCanvasPng();
          lastPixels = pixels;
          try {
            if (savedNativePng === null)
              assertNativeCanvasContent(emptyNativePng, pixels);
            else
              assertNativeCanvasContent(emptyNativePng, savedNativePng, pixels);
            return true;
          } catch (error) {
            if (error instanceof assert.AssertionError) return false;
            throw error;
          }
        },
        {
          timeout: 30_000,
          interval: 500,
          timeoutMsg:
            'The fitted native canvas did not present the saved content pixels',
        },
      )
      .catch(async (error: unknown) => {
        if (lastPixels !== null)
          await writeFile(
            `${outputDirectory}/${scenario}-native-proof-failure.png`,
            lastPixels,
          ).catch(() => undefined);
        throw error;
      });
  }

  async function complete(
    prompt: string,
    minimumLayers: number,
  ): Promise<void> {
    await start(prompt);
    await browser.waitUntil(pollSnapshot, {
      timeout: RUN_TIMEOUT_MS,
      interval: 2_000,
      timeoutMsg:
        'The real delegated design run did not produce an authoritative terminal outcome.',
    });
    await observe('terminal');
    assert.ok(documentId);
    const receipt = assertLiveCompletion(latestSnapshot, documentId);
    assert.ok(
      delegated,
      'The actual chat must delegate canvas work; a direct design-run shortcut does not pass',
    );
    await browser.waitUntil(
      async () =>
        isLiveConversationCompleted((await readLiveUiEvidence()).conversation),
      {
        timeout: 90_000,
        interval: 1_000,
        timeoutMsg:
          'The parent AI conversation did not finish successfully after its delegated canvas work',
      },
    );
    await observe('conversation-completed');
    await browser.waitUntil(
      async () => {
        const ui = await readLiveUiEvidence();
        return (
          receipt.rootIds.every((id) =>
            ui.layers.some((layer) => layer.id === id),
          ) && isCurrentScenePresented(await readLiveNativePresentation())
        );
      },
      {
        timeout: 30_000,
        interval: 500,
        timeoutMsg: 'Saved roots did not reach the canonical native canvas',
      },
    );
    await fitNativeContent();
    const beforeReload = await observe('saved');
    assertPersistedLiveLayers(receipt, beforeReload.layers);
    assert.ok(
      beforeReload.layers.length >= minimumLayers,
      'The composed design must contain real document layers',
    );
    assert.ok(
      beforeReload.layerRows.length > 0,
      'Saved content must appear in the normal Layers panel',
    );
    assertVisibleNativeDocument(await readLiveNativeDocument());
    const savedIds = beforeReload.layers.map((layer) => layer.id).sort();
    const presentationBeforeReload = await readLiveNativePresentation();
    assert.ok(isCurrentScenePresented(presentationBeforeReload));
    await writeFile(
      `${outputDirectory}/${scenario}-before-reload-presentation.json`,
      JSON.stringify(presentationBeforeReload, null, 2),
    );
    await browser.refresh();
    await browser
      .$('[aria-label="Editor tools"]')
      .waitForDisplayed({ timeout: 30_000 });
    await browser.waitUntil(
      async () => {
        const ui = await readLiveUiEvidence();
        return (
          savedIds.every((id) => ui.layers.some((layer) => layer.id === id)) &&
          isNewScenePresentedAfterReload(
            presentationBeforeReload,
            await readLiveNativePresentation(),
          )
        );
      },
      {
        timeout: 30_000,
        interval: 500,
        timeoutMsg:
          'Persisted layers were not restored and presented after reload',
      },
    );
    latestSnapshot = await readLiveRunSnapshot(documentId, runId);
    assert.deepEqual(assertLiveCompletion(latestSnapshot, documentId), receipt);
    await fitNativeContent();
    const reloaded = await observe('reloaded');
    assertPersistedLiveLayers(receipt, reloaded.layers);
    assert.deepEqual(reloaded.layers.map((layer) => layer.id).sort(), savedIds);
    assert.ok(reloaded.layerRows.length > 0);
    assertVisibleNativeDocument(await readLiveNativeDocument());
    console.info(
      '[LIVE-AI]',
      JSON.stringify({
        scenario,
        ...receipt,
        phase: 'passed-after-reload',
        layerCount: reloaded.layers.length,
      }),
    );
  }

  beforeEach(async function () {
    scenario = this.currentTest!.title.split(' — ')[0]!.toLowerCase();
    documentId = null;
    runId = null;
    latestSnapshot = null;
    delegated = false;
    lastSequence = null;
    emptyNativePng = null;
    savedNativePng = null;
    await mkdir(outputDirectory, { recursive: true });
  });

  afterEach(async function () {
    if (this.currentTest?.state !== 'failed' || documentId === null) return;
    await observe('failure').catch(() => undefined);
    const stop = await browser.$('[aria-label="Stop generation"]');
    if (await stop.isDisplayed().catch(() => false))
      await click('[aria-label="Stop generation"]').catch(() => undefined);
  });

  it('LIVE-AI-001 — create rect delegates and persists a native design through reload', async () => {
    await complete(configuration.simplePrompt, 1);
  });
  it('LIVE-AI-002 — a Netflix-like app delegates and persists a complete composed design through reload', async () => {
    await complete(configuration.complexPrompt, 10);
  });
  it('LIVE-AI-003 — cancelling real delegated work records cancellation without claiming completion', async () => {
    await start(configuration.complexPrompt);
    await browser.waitUntil(
      async () => {
        await pollSnapshot();
        return runId !== null;
      },
      { timeout: 120_000, interval: 2_000 },
    );
    await click('[aria-label="Stop generation"]');
    await browser.waitUntil(pollSnapshot, { timeout: 60_000, interval: 1_000 });
    const outcome = evidenceObject(latestSnapshot!.outcome);
    assert.ok(
      outcome.code === 'CANCELLED_NO_COMMIT' ||
        (outcome.code === 'LIVE_APPLIED' &&
          evidenceObject(outcome.payload).stopReason === 'cancelled'),
    );
    await observe('cancelled');
  });
});
