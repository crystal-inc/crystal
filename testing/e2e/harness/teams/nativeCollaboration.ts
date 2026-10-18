import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, isAbsolute } from 'node:path';
import { encode } from 'fast-png';
import { browser, expect } from '@wdio/globals';
import { createHarness } from '../index.ts';
import { readE2EAccount } from '../../config/e2eAccount.ts';
import {
  NATIVE_E2E_PROFILE,
  NATIVE_E2E_APP_BUNDLE_PATH,
} from '../../config/nativeE2EArtifact.ts';
import { artifactPath } from '../../config/paths.ts';
import { currentExecution } from '../core/runtime/execution.ts';
import { requireNativePointerCommand } from '../../services/nativeRuntime/pointerCommands.ts';
import { parseNativeHeldPointerProgramRequest } from '../../services/nativeRuntime/pointerProtocol.ts';
import {
  createConfirmedE2EAccount,
  finishNativeTeamsOnboarding,
  nativeTeamsClick,
  nativeTeamsVisible,
  signInNativeTeams,
  signInTeamsAccount,
} from './accounts.ts';
import {
  openTeamsBrowser,
  teamsUi,
  readPendingWorkspaceOperations,
  waitForCanonicalWorkspace,
  TEAMS_TIMEOUT,
  type TeamsBrowser,
} from './catalog.ts';
import {
  canvasBounds,
  colourBounds,
  waitForPaint,
  observeAuthorInput,
  MAGENTA,
  type Bounds,
  type Colour,
} from './liveCollaboration.ts';
import { decodeRgbaImage } from '../editor/visual/pngComparison.ts';
import { MAIN_LAYERS_ACCESSIBLE_NAME } from '../editor/inspector.ts';
import { observeCollaborationWire } from './collaborationWireEvidence.ts';
import {
  nativeCaptureRequest,
  decodeNativeRgba,
} from './nativeCanvasReadback.ts';

interface NativeTauriExecutor {
  execute(script: string, ...args: unknown[]): Promise<unknown>;
}
function isTauriExecutor(value: unknown): value is NativeTauriExecutor {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'execute') === 'function'
  );
}

export const nativeEvidenceRoot = () =>
  artifactPath(currentExecution(), 'live-collaboration-native');
export async function saveNativeEvidence(label: string, value: unknown) {
  await mkdir(nativeEvidenceRoot(), { recursive: true });
  await writeFile(
    resolve(nativeEvidenceRoot(), `${label}.json`),
    JSON.stringify(value, null, 2),
  );
}

/** Reads the real last-flushed Metal surface; a WebView snapshot omits it. */
export async function captureNativeCanvas(label: string) {
  const bounds = await canvasBounds(browser);
  const dpr = await browser.execute(() => window.devicePixelRatio);
  const request = nativeCaptureRequest(bounds, dpr);
  const tauri: unknown = Reflect.get(browser, 'tauri');
  if (!isTauriExecutor(tauri))
    throw new Error('Native embedded Tauri executor is required');
  const bytes: unknown = await tauri.execute(
    `
    const value = await window.__TAURI__.core.invoke('sample_pixels', arguments[0]);
    if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
    if (ArrayBuffer.isView(value)) return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    return value;
  `,
    request,
  );
  const png = Buffer.from(
    encode({
      width: request.w,
      height: request.h,
      channels: 4,
      data: decodeNativeRgba(bytes, request.w, request.h),
    }),
  );
  await mkdir(nativeEvidenceRoot(), { recursive: true });
  await writeFile(resolve(nativeEvidenceRoot(), `${label}.png`), png);
  await saveNativeEvidence(`${label}-mapping`, { bounds, dpr, request });
  return { image: decodeRgbaImage(png, label), bounds };
}

export async function waitForNativePaint(
  colour: Colour,
  expected: Bounds | null,
  label: string,
): Promise<Bounds> {
  let observed: Bounds | null = null;
  await browser.waitUntil(
    async () => {
      observed = colourBounds(await captureNativeCanvas(label), colour);
      return (
        observed !== null &&
        (expected === null ||
          (Math.abs(observed.x - expected.x) <= 2 &&
            Math.abs(observed.y - expected.y) <= 2 &&
            Math.abs(observed.width - expected.width) <= 2 &&
            Math.abs(observed.height - expected.height) <= 2))
      );
    },
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg: `${label}: native Metal paint must match ${JSON.stringify(expected)}`,
    },
  );
  return observed!;
}

/** Existing retained native pointer state; original gesture lease alone owns release. */
export async function continueNativeHeld(
  point: { x: number; y: number },
  label: string,
) {
  requireNativePointerCommand(browser, 'crystalBeginNativePointer');
  const request = parseNativeHeldPointerProgramRequest({
    protocolVersion: 4,
    coordinateSpace: 'viewport-css-pixels',
    programId: label,
    ticks: [
      {
        durationMs: 150,
        actions: [
          {
            type: 'pointerMove',
            x: Math.round(point.x),
            y: Math.round(point.y),
          },
        ],
      },
    ],
  });
  const result = await browser.crystalBeginNativePointer(request);
  await saveNativeEvidence(label, { request, result });
  expect(result.finalPointerState.pressedButtons).toEqual(['primary']);
  return result;
}

export async function focusNativeCanvas(point: { x: number; y: number }) {
  // Request OS activation at this explicit focus boundary. AppKit's in-app
  // activation request can be refused after a browser handoff. Held pointer
  // continuations never call this helper and still cancel on real window blur.
  await promisify(execFile)(
    '/usr/bin/open',
    ['-a', NATIVE_E2E_APP_BUNDLE_PATH],
    { timeout: 10_000 },
  );
  await createHarness().input.movePointerTo({
    x: point.x - 1,
    y: point.y - 1,
    width: 2,
    height: 2,
  });
  await browser.waitUntil(() => browser.execute(() => document.hasFocus()), {
    timeout: TEAMS_TIMEOUT,
    timeoutMsg: 'Actual native window must own input focus',
  });
  await browser.waitUntil(
    () =>
      browser.execute(
        (p: { x: number; y: number }) =>
          document.elementFromPoint(p.x, p.y)?.tagName === 'CANVAS',
        point,
      ),
    {
      timeout: TEAMS_TIMEOUT,
      timeoutMsg: 'Native input must hit exposed product canvas',
    },
  );
}

/** Native uses the runner's real product bearer/Keychain session; canonical observation belongs to guest. */
export async function withNativeCollaboration(
  test: (pair: {
    h: ReturnType<typeof createHarness>;
    ui: ReturnType<typeof teamsUi>;
    peer: ReturnType<typeof teamsUi>;
    guest: TeamsBrowser;
    workspaceId: string;
    linkId: string;
    start: Bounds;
    ownerStart: Bounds;
    collaboratorColour: Colour;
    recordWireStage?: (label: string) => Promise<void>;
  }) => Promise<void>,
) {
  const h = createHarness(),
    ui = teamsUi();
  if (h.automationProfile.id !== 'macos-embedded')
    throw new Error(
      'Native collaboration requires the public embedded profile',
    );
  let stopObserving: () => Promise<void> = async () => {};
  const diagnostics = process.env.CRYSTAL_E2E_NATIVE_API_DIAGNOSTICS === '1';
  type WireObserver = Awaited<ReturnType<typeof observeCollaborationWire>>;
  let nativeWire: WireObserver | undefined;
  const wireError = (error: unknown) => ({
    diagnosticError: true,
    errorType:
      error instanceof TypeError
        ? 'TypeError'
        : error instanceof Error
          ? 'Error'
          : typeof error,
  });
  const startWire = async (
    driver: TeamsBrowser,
    side: string,
    preload = false,
  ) => {
    if (!diagnostics) return undefined;
    try {
      return await observeCollaborationWire(driver, { preload });
    } catch (error) {
      await saveNativeEvidence(`wire-install-${side}`, wireError(error));
      return undefined;
    }
  };
  const snapshotWire = async (observer: WireObserver | undefined) => {
    if (!observer) return { installed: false };
    try {
      return await observer.snapshot();
    } catch (error) {
      return wireError(error);
    }
  };
  const stopWire = async (side: string, observer: WireObserver | undefined) => {
    if (!diagnostics) return;
    let evidence: unknown;
    try {
      evidence = observer ? await observer.stop() : { installed: false };
    } catch (error) {
      evidence = wireError(error);
    }
    await saveNativeEvidence(`wire-final-${side}`, evidence);
  };
  try {
    // Complete the shared owner's ordinary onboarding, then explicitly switch
    // the native bearer session: previous Teams scenarios may own another account.
    const setup = await openTeamsBrowser();
    try {
      await signInTeamsAccount(readE2EAccount(), setup);
    } finally {
      await setup.deleteSession();
    }
    await browser.refresh();
    await finishNativeTeamsOnboarding();
    await nativeTeamsClick('Account menu');
    await nativeTeamsClick('Sign out');
    await browser.waitUntil(() => nativeTeamsVisible('Welcome to Crystal'), {
      timeout: TEAMS_TIMEOUT,
    });
    await signInNativeTeams(readE2EAccount());
    stopObserving = await observeAuthorInput(browser);
    if (diagnostics) {
      // Isolate WebView storage support in a disposable database. This never
      // reads or writes the product document, outbox, auth or canonical state.
      await saveNativeEvidence(
        'binary-storage-probe',
        await browser.execute(async () => {
          const name = `crystal-e2e-binary-probe-${crypto.randomUUID()}`;
          const failure = (error: unknown) => ({
            type: typeof error,
            name:
              error && typeof error === 'object' && 'name' in error
                ? String(error.name).slice(0, 80)
                : null,
            message:
              error && typeof error === 'object' && 'message' in error
                ? String(error.message).slice(0, 512)
                : null,
          });
          const open = indexedDB.open(name, 1);
          open.onupgradeneeded = () => open.result.createObjectStore('bytes');
          const database = await new Promise<IDBDatabase>((resolve, reject) => {
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const outcomes: unknown[] = [];
          try {
            for (const kind of ['typed-array', 'blob']) {
              const transaction = database.transaction('bytes', 'readwrite');
              let requestFailure: unknown;
              const complete = new Promise<void>((resolve, reject) => {
                transaction.oncomplete = () => resolve();
                transaction.onerror = (event) => {
                  if (event.target instanceof IDBRequest)
                    requestFailure = event.target.error;
                };
                transaction.onabort = () =>
                  reject(requestFailure ?? transaction.error);
              });
              try {
                const bytes = new Uint8Array([1, 2, 3]);
                const value = kind === 'blob' ? new Blob([bytes]) : bytes;
                transaction.objectStore('bytes').add(value, kind);
                await complete;
                outcomes.push({ kind, ok: true });
              } catch (error) {
                // A synchronous structured-clone throw may leave a live empty
                // transaction; let it complete before closing the scratch DB.
                await complete.catch(() => undefined);
                outcomes.push({ kind, ok: false, error: failure(error) });
              }
            }
          } finally {
            database.close();
            await new Promise<void>((resolve, reject) => {
              const remove = indexedDB.deleteDatabase(name);
              remove.onsuccess = () => resolve();
              remove.onerror = () => reject(remove.error);
            });
          }
          return outcomes;
        }),
      );
    }
    nativeWire = await startWire(browser, 'native');
    await ui.click('Drafts');
    await ui.screen('Drafts file collection');
    await ui.screen('Create a personal file in Drafts');
    const path = await ui.createWorkspace(),
      workspaceId = path.split('/').at(-1)!;
    await saveNativeEvidence(
      'creation-renderer-before-wait',
      await browser.execute(() =>
        Array.from(document.querySelectorAll('output'))
          .map((element) => element.getAttribute('aria-label'))
          .filter((name) => name?.startsWith('Canvas renderer:')),
      ),
    );
    await saveNativeEvidence(
      'hosted-runtime-capabilities',
      await browser.execute(() => ({
        protocol: location.protocol,
        origin: location.origin,
        secure: window.isSecureContext,
        online: navigator.onLine,
        hasCrypto: !!globalThis.crypto,
        hasSubtle: !!globalThis.crypto?.subtle,
        notices: Array.from(document.querySelectorAll('[role="status"]')).map(
          (el) => el.textContent,
        ),
      })),
    );
    const recordPending = async (label: string) => {
      try {
        await saveNativeEvidence(
          label,
          await readPendingWorkspaceOperations(browser, workspaceId),
        );
      } catch (error) {
        await saveNativeEvidence(label, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    };
    await recordPending('native-pending-before-ready');
    try {
      await browser.waitUntil(
        () =>
          browser.execute(
            () =>
              !Array.from(document.querySelectorAll('[role="status"]')).some(
                (el) =>
                  /Connecting to verify this file|Editing is paused|View only/.test(
                    el.textContent ?? '',
                  ),
              ),
          ),
        {
          timeout: TEAMS_TIMEOUT,
          timeoutMsg:
            'Hosted native edit authority must become ready before physical authoring',
        },
      );
    } catch (error) {
      await recordPending('native-pending-readiness-failure');
      throw error;
    }
    await browser
      .$('[aria-label="Canvas renderer: Metal"]')
      .waitForExist({ timeout: TEAMS_TIMEOUT });
    const canvas = await canvasBounds(browser);
    const point = {
      x: Math.round(canvas.x + canvas.width * 0.5),
      y: Math.round(canvas.y + canvas.height * 0.25),
    };
    await focusNativeCanvas(point);
    await h.editor.selectTool('rectangle');
    await saveNativeEvidence(
      'creation-ui-preconditions',
      await browser.execute(() => ({
        renderer: document
          .querySelector('output[aria-label^="Canvas renderer:"]')
          ?.getAttribute('aria-label'),
        shapesPressed: document
          .querySelector('[aria-label="Shapes"]')
          ?.getAttribute('aria-pressed'),
        popupPresent: !!document.querySelector('[aria-label="Shapes options"]'),
        focused: document.hasFocus(),
      })),
    );
    await h.input.clickBounds({
      x: point.x - 1,
      y: point.y - 1,
      width: 2,
      height: 2,
    });
    await h.editor.selectLayerPath(['Rectangle 1']);
    expect(await (await h.editor.property('Width')).value()).toBe('100');
    expect(await (await h.editor.property('Height')).value()).toBe('100');
    await browser.waitUntil(
      async () =>
        (await readPendingWorkspaceOperations(browser, workspaceId)).length ===
        0,
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: 'Native creation must receive real publication receipt',
      },
    );
    await (await h.editor.property('Fill 1 color')).click();
    const hex = await h.editor.property('Hex color');
    await hex.setValue('#FF00FF');
    await hex.waitForValue('#FF00FF');
    await h.input.keyboard.press('Escape');
    await browser.waitUntil(
      async () =>
        (await readPendingWorkspaceOperations(browser, workspaceId)).length ===
        0,
      {
        timeout: TEAMS_TIMEOUT,
        timeoutMsg: 'Native magenta fill must receive real publication receipt',
      },
    );
    const ownerStart = await waitForNativePaint(
      MAGENTA,
      null,
      'native-initial',
    );
    // Embedded WDIO OPTION.click does not perform the platform select's
    // default action. Prepare sharing through this same owner's ordinary web
    // UI; native creation, held input, publication and Metal readback remain
    // the subject of this journey. No DOM values or sharing state are forced.
    const sharingOwner = await openTeamsBrowser();
    let editLink: string;
    let linkId: string;
    try {
      await signInTeamsAccount(readE2EAccount(), sharingOwner);
      const sharing = teamsUi(sharingOwner);
      await sharing.navigate(path);
      await sharing.click('Share');
      await sharing.select(
        'Who can open this link',
        'Anyone with the link, signed in',
      );
      await sharing.select('Link permission', 'Can edit');
      expect(await sharing.field('Who can open this link').getValue()).toBe(
        'any-authenticated-with-link',
      );
      expect(await sharing.field('Link permission').getValue()).toBe('edit');
      await sharing.click('Save link access');
      await sharing.control('Save link access').waitForEnabled({
        reverse: true,
        timeout: TEAMS_TIMEOUT,
      });
      await sharing
        .field('Current sharing link')
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      editLink = String(await sharing.field('Current sharing link').getValue());
      linkId = new URL(editLink).searchParams.get('linkId')!;
      await sharing.click('Close');
      await sharing.click('Share');
      const savedMode = await sharing
        .field('Who can open this link')
        .getValue();
      const savedLevel = await sharing.field('Link permission').getValue();
      await saveNativeEvidence('web-owner-sharing-readback', {
        setupSurface: 'ordinary authenticated web owner UI',
        nativeCreatedWorkspace: workspaceId,
        mode: savedMode,
        level: savedLevel,
        saveEnabled: await sharing.control('Save link access').isEnabled(),
      });
      expect(savedMode).toBe('any-authenticated-with-link');
      expect(savedLevel).toBe('edit');
      expect(await sharing.control('Save link access').isEnabled()).toBe(false);
      await sharing.click('Close');
    } finally {
      await sharingOwner.deleteSession();
    }
    const guest = await openTeamsBrowser();
    let guestWire: WireObserver | undefined;
    try {
      await guest.setViewport(
        await browser.execute(() => ({
          width: innerWidth,
          height: innerHeight,
          devicePixelRatio,
        })),
      );
      await createConfirmedE2EAccount(
        {
          email: `native-peer-${randomUUID()}@crystal.test`,
          password: `Pass-${randomUUID()}`,
        },
        guest,
      );
      const peer = teamsUi(guest);
      guestWire = await startWire(guest, 'guest', true);
      await peer.openLink(editLink);
      await peer.control('Share').waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      await guest
        .$(
          `//*[@role='tree'][@aria-label='${MAIN_LAYERS_ACCESSIBLE_NAME}']//*[@role='treeitem'][@aria-label='Rectangle 1']`,
        )
        .waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const roster = guest.$('[aria-label="Collaborators"] [aria-label="E2E"]');
      await roster.waitForDisplayed({ timeout: TEAMS_TIMEOUT });
      const colour = await guest.execute(
        (element: HTMLElement) => getComputedStyle(element).backgroundColor,
        (await roster.getElement()) as unknown as HTMLElement,
      );
      const channels = colour.match(/\d+/g)?.map(Number);
      if (!channels || channels.length < 3)
        throw new Error(`Native collaborator avatar colour missing: ${colour}`);
      const collaboratorColour: Colour = [
        channels[0]!,
        channels[1]!,
        channels[2]!,
      ];
      const start = await waitForPaint(
        guest,
        MAGENTA,
        ownerStart,
        'native-peer-before',
      );
      await waitForCanonicalWorkspace(
        guest,
        readE2EAccount().apiOrigin,
        workspaceId,
        () => true,
        linkId,
      );
      const authorRenameEnabled = await ui
        .control('Rename selected layer')
        .isEnabled();
      expect(authorRenameEnabled).toBe(true);
      await saveNativeEvidence('actor-identity', {
        target: h.target.id,
        renderer: h.target.renderer,
        authorRenameEnabled,
        profile: h.automationProfile.id,
        nativeBundle: NATIVE_E2E_PROFILE.identifier,
        workspaceId,
        nativeSessionCarrier: 'product-bearer-keychain',
        canonicalObserver: 'independent-web-guest',
        rosterColour: collaboratorColour,
      });
      await test({
        h,
        ui,
        peer,
        guest,
        workspaceId,
        linkId,
        start,
        ownerStart,
        collaboratorColour,
        recordWireStage: diagnostics
          ? async (label) => {
              // execute and BiDi readback are passive: never activate or refocus
              // either participant while the original native lease remains held.
              const [native, peer] = await Promise.all([
                snapshotWire(nativeWire),
                snapshotWire(guestWire),
              ]);
              await saveNativeEvidence(`wire-stage-${label}`, {
                native,
                guest: peer,
              });
            }
          : undefined,
      });
      const captureCommand =
        process.env.CRYSTAL_E2E_NATIVE_COMPOSED_CAPTURE_COMMAND;
      if (captureCommand !== undefined) {
        if (!isAbsolute(captureCommand))
          throw new Error(
            'Native composed capture command must be an absolute trusted installed executable',
          );
        const session = `crystal-native-${currentExecution().runId}`;
        const opened = await promisify(execFile)(
          captureCommand,
          [
            'open',
            '--surface',
            'frontmost-app',
            '--platform',
            'macos',
            '--session',
            session,
          ],
          { timeout: 30_000 },
        );
        await saveNativeEvidence('composed-app-open', opened);
        if (!opened.stdout.includes(NATIVE_E2E_PROFILE.identifier))
          throw new Error(
            'Native composed capture did not identify the exact current worktree bundle',
          );
        const capture = await promisify(execFile)(
          captureCommand,
          [
            'screenshot',
            resolve(nativeEvidenceRoot(), 'native-composed.png'),
            '--platform',
            'macos',
            '--session',
            session,
          ],
          { timeout: 30_000 },
        );
        await saveNativeEvidence('composed-app-capture', capture);
      }
    } finally {
      try {
        await stopWire('guest', guestWire);
      } finally {
        await guest.deleteSession();
      }
    }
  } finally {
    try {
      await stopWire('native', nativeWire);
    } finally {
      await stopObserving();
    }
  }
}
