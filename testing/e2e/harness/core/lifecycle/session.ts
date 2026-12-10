import { browser } from '@wdio/globals';

import {
  sessionAdapterKey,
  type SessionAdapterKey,
} from '../runtime/adapters.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../wait.ts';
import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from '../accessibility/element.ts';
import type { PointerInput } from '../input/input.ts';
import type { E2ETarget } from '../runtime/target.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import { requireNativeRuntimeCommand } from '../../../services/nativeRuntime/runtimeCommands.ts';
import { E2E_WORKSPACE_LAUNCHER_NAME } from './scenario.ts';
import {
  createSessionStorage,
  type SessionStorageHarness,
} from './sessionStorage.ts';
import {
  E2EResetFailedError,
  readResetStatus,
  RESET_STATUS_NAME,
} from './reset.ts';
import { waitForExpectedBackend } from './renderer.ts';
import { waitForCanvasRoot } from '../accessibility/canvasRoot.ts';
import { readSerializedValue } from '../accessibility/serializedValue.ts';

const STORAGE_RESET_CONTROL_NAME = 'Clear E2E application storage';
const STORAGE_RESET_STATUS_NAME = 'E2E application storage reset status';

type StorageResetStatus =
  | { readonly state: 'idle' | 'applying' }
  | {
      readonly state: 'ready';
      readonly indexedDbDatabases: number;
      readonly cacheStorageEntries: number;
    }
  | { readonly state: 'failed'; readonly reason: string };

function parseStorageResetStatus(serialized: string): StorageResetStatus {
  const value: unknown = JSON.parse(serialized);
  if (!value || typeof value !== 'object') {
    throw new Error('E2E application storage reset status must be an object');
  }
  const candidate = value as Record<string, unknown>;
  if (
    !['idle', 'applying', 'ready', 'failed'].includes(String(candidate.state))
  ) {
    throw new Error(
      'E2E application storage reset status has an invalid state',
    );
  }
  if (
    candidate.state === 'ready' &&
    (typeof candidate.indexedDbDatabases !== 'number' ||
      typeof candidate.cacheStorageEntries !== 'number')
  ) {
    throw new Error('Ready E2E application storage reset status is incomplete');
  }
  if (candidate.state === 'failed' && typeof candidate.reason !== 'string') {
    throw new Error(
      'Failed E2E application storage reset status has no reason',
    );
  }
  return value as StorageResetStatus;
}

async function clearApplicationStorage(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): Promise<void> {
  await input.clickControl(
    await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      STORAGE_RESET_CONTROL_NAME,
    ),
  );
  await waitUntilValue(
    async () => {
      const matches = await findAllByAccessibleName(
        target,
        automationProfile,
        STORAGE_RESET_STATUS_NAME,
        browser,
      );
      if (matches.length !== 1) {
        return retryableObservation(
          new Error(
            `Expected one ${JSON.stringify(STORAGE_RESET_STATUS_NAME)}, found ${matches.length}`,
          ),
        );
      }
      const status = await readSerializedValue(
        matches[0]!,
        parseStorageResetStatus,
      );
      if (status.state === 'failed') {
        throw new Error(
          `E2E application storage reset failed: ${status.reason}`,
        );
      }
      return status.state === 'ready'
        ? observedValue(status)
        : retryableObservation(
            new Error(`E2E application storage reset is ${status.state}`),
          );
    },
    () => true,
    { description: 'cleared E2E application storage' },
  );
}

/**
 * The visible launcher that rebuilds the canonical E2E workspace. Reset drives
 * the UI through this control — never a storage/IndexedDB backdoor — so the
 * cleared state is exactly what a user would produce.
 */
export interface Session {
  readonly storage: SessionStorageHarness;
  readonly contexts: SessionContexts;
  /** Bring the target to a fresh picker (web navigation / native relaunch). */
  launch(): Promise<void>;
  /** Reload the current document/WebView without replacing its session. */
  reloadCurrentSession(): Promise<void>;
  /** End the driver session for this target. */
  close(): Promise<void>;
  /** Restart to the picker, then rebuild the workspace through its launcher. */
  reset(): Promise<void>;
  /** Replace the active application context with a genuinely fresh session. */
  startFresh(): Promise<void>;
}

export interface SessionContexts {
  current(): Promise<string>;
  openIndependent(): Promise<string>;
  switchTo(id: string): Promise<void>;
  closeCurrent(): Promise<void>;
}

interface SessionLifecycleAdapter {
  prepareWorkspacePicker(): Promise<void>;
  recoverApplicationSurface(): Promise<void>;
  launch(): Promise<void>;
  reloadCurrentSession(): Promise<void>;
  close(): Promise<void>;
  restartToPicker(): Promise<void>;
}

/**
 * Is this the driver telling us the browser is GONE, rather than the page being
 * in a state we dislike?
 *
 * The two are different kinds of bad news and only one of them is recoverable
 * by navigating. A crashed tab takes its WebDriver session with it, and every
 * subsequent command — including the navigation the recovery path is built on —
 * answers `invalid session id` instead of doing anything.
 */
function isDeadSessionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('invalid session id') ||
    message.includes('session not found') ||
    message.includes('session deleted')
  );
}

/**
 * Navigate to the app entry point, and if the session itself has died, START A
 * NEW ONE and navigate that.
 *
 * Every resettable spec in a run shares one browser, so a tab that crashes part
 * way through takes every REMAINING spec file with it — they report a failed
 * `before all` hook and never execute a single case. That is an infrastructure
 * death reported as a wall of product failures, which is the most expensive
 * shape a failure can have: it hides whatever real defect was next in line.
 *
 * `reloadSession` is the only way back, because it replaces the session rather
 * than talking through it. The recovered browser is genuinely fresh — no
 * storage, no document — which is exactly what the caller's cold path is about
 * to rebuild anyway.
 */
async function navigateToEntryPointSurvivingSessionDeath(): Promise<void> {
  try {
    await browser.url('/');
    return;
  } catch (error: unknown) {
    if (!isDeadSessionError(error)) throw error;
  }
  await browser.reloadSession();
  await browser.url('/');
}

const SESSION_ADAPTERS: Record<SessionAdapterKey, SessionLifecycleAdapter> = {
  'web-navigation': {
    async prepareWorkspacePicker() {
      await browser.url('/');
    },
    async recoverApplicationSurface() {
      await navigateToEntryPointSurvivingSessionDeath();
    },
    async launch() {
      await browser.url('/');
    },
    async reloadCurrentSession() {
      // The E2E web build is served as static files without an SPA history
      // fallback. Reloading an editor route would therefore request that route
      // from the server and return `Cannot GET ...`. Rebuild the document at
      // the entry point, then restore the same client-side route through the
      // browser history contract. This preserves both sessionStorage and the
      // workspace the user was actually editing.
      const current = new URL(await browser.getUrl());
      const route = `${current.pathname}${current.search}${current.hash}`;
      await browser.url('/');
      if (route !== '/') {
        await browser.execute((path) => {
          window.history.replaceState(null, '', path);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }, route);
      }
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      await browser.url('/');
    },
  },
  'embedded-reset': {
    async prepareWorkspacePicker() {
      // The embedded WebDriver session starts with the packaged app at the
      // picker and remains alive for all subsequent visible fixture resets.
    },
    async recoverApplicationSurface() {
      await browser.reloadSession();
    },
    async launch() {},
    async reloadCurrentSession() {
      requireNativeRuntimeCommand(browser, 'crystalReloadMainWebview');
      await browser.crystalReloadMainWebview();
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      // The launcher belongs to the dashboard; a cold reset may start in an editor.
      await browser.reloadSession();
    },
  },
  'appium-relaunch': {
    async prepareWorkspacePicker() {
      // WDIO creates the Appium session and launches the packaged app at the
      // picker before the first spec command. Preserve that session so a spec
      // can bootstrap once, then use in-app fixture resets throughout.
    },
    async recoverApplicationSurface() {
      await browser.reloadSession();
    },
    async launch() {
      await browser.reloadSession();
    },
    async reloadCurrentSession() {
      requireNativeRuntimeCommand(browser, 'crystalReloadMainWebview');
      await browser.crystalReloadMainWebview();
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      await browser.reloadSession();
    },
  },
};

export type ApplicationSurface = 'editor' | 'picker';

async function waitForApplicationSurface(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  expected?: ApplicationSurface,
): Promise<ApplicationSurface> {
  return waitUntilValue(
    async () => {
      try {
        const resetStatuses = await findAllByAccessibleName(
          target,
          automationProfile,
          RESET_STATUS_NAME,
          browser,
        );
        if (resetStatuses.length > 1) {
          throw new Error(
            `Expected one accessible name ${JSON.stringify(RESET_STATUS_NAME)}, found ${resetStatuses.length}`,
          );
        }
        if (resetStatuses.length === 1) {
          return observedValue<ApplicationSurface>('editor');
        }

        const launcher = await findAllByAccessibleName(
          target,
          automationProfile,
          E2E_WORKSPACE_LAUNCHER_NAME,
          browser,
        );
        if (launcher.length > 1) {
          throw new Error(
            `Expected one accessible name ${JSON.stringify(E2E_WORKSPACE_LAUNCHER_NAME)}, found ${launcher.length}`,
          );
        }
        if (launcher.length === 1) {
          return observedValue<ApplicationSurface>('picker');
        }
        return retryableObservation(
          new Error('Application surface is not materialized'),
        );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (surface) => expected === undefined || surface === expected,
    {
      description:
        expected === undefined
          ? 'application surface after current-session reload'
          : `${expected} application surface`,
    },
  );
}

function automationSessionId(): string {
  const sessionId = browser.sessionId;
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
    throw new Error('WebDriver automation session ID is unavailable');
  }
  return sessionId;
}

async function nativeBootId(): Promise<string> {
  requireNativeRuntimeCommand(browser, 'crystalGetNativeRuntimeIdentity');
  return (await browser.crystalGetNativeRuntimeIdentity()).bootId;
}

export async function prepareWorkspacePicker(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  await SESSION_ADAPTERS[
    sessionAdapterKey(target, automationProfile)
  ].prepareWorkspacePicker();
}

/**
 * Recover a poisoned or unknown app state and report the surface materialized
 * by the relaunch. Native drivers may restore either the editor or the picker.
 */
export async function recoverApplicationSurface(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<ApplicationSurface> {
  await SESSION_ADAPTERS[
    sessionAdapterKey(target, automationProfile)
  ].recoverApplicationSurface();
  return waitForApplicationSurface(target, automationProfile);
}

/**
 * Open `url` in a new window and make it the session's current context.
 * WebdriverIO 10 over BiDi opens the window without switching to it, so the
 * new handle is found by comparing the handles before and after.
 */
async function openWindowAndSwitch(url: string): Promise<string> {
  const before = new Set(await browser.getWindowHandles());
  await browser.newWindow(url);
  const opened = (await browser.getWindowHandles()).find(
    (handle) => !before.has(handle),
  );
  if (opened === undefined) {
    throw new Error(`No new window context appeared for ${url}`);
  }
  await browser.switchToWindow(opened);
  return opened;
}

export function createSession(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): Session {
  const adapter =
    SESSION_ADAPTERS[sessionAdapterKey(target, automationProfile)];
  const hasNativeRuntime = target.os === 'macos';
  const replaceApplicationContext = async (): Promise<void> => {
    if (target.host === 'web') {
      const previousContext = await browser.getWindowHandle();
      const origin = new URL(await browser.getUrl()).origin;
      const freshContext = await openWindowAndSwitch(`${origin}/`);
      await browser.switchToWindow(previousContext);
      await browser.closeWindow();
      await browser.switchToWindow(freshContext);
    } else {
      await browser.reloadSession();
    }
    await waitForApplicationSurface(target, automationProfile);
  };
  return {
    storage: createSessionStorage(target, automationProfile),
    contexts: {
      async current(): Promise<string> {
        if (target.host !== 'web') {
          throw new Error('Independent window contexts are web-only');
        }
        return browser.getWindowHandle();
      },
      async openIndependent(): Promise<string> {
        if (target.host !== 'web') {
          throw new Error('Independent window contexts are web-only');
        }
        const origin = new URL(await browser.getUrl()).origin;
        return openWindowAndSwitch(`${origin}/`);
      },
      async switchTo(id: string): Promise<void> {
        if (target.host !== 'web') {
          throw new Error('Independent window contexts are web-only');
        }
        if (id.trim().length === 0) {
          throw new Error('Window context id cannot be empty');
        }
        await browser.switchToWindow(id);
      },
      async closeCurrent(): Promise<void> {
        if (target.host !== 'web') {
          throw new Error('Independent window contexts are web-only');
        }
        await browser.closeWindow();
      },
    },
    async launch(): Promise<void> {
      await adapter.launch();
    },
    async reloadCurrentSession(): Promise<void> {
      const driverBefore = automationSessionId();
      const bootBefore = hasNativeRuntime ? await nativeBootId() : null;
      const surfaceBefore = await waitForApplicationSurface(
        target,
        automationProfile,
      );
      const pageBootBefore =
        surfaceBefore === 'editor'
          ? (await readResetStatus(target, automationProfile)).bootId
          : null;
      await adapter.reloadCurrentSession();
      if (pageBootBefore === null) {
        await waitForApplicationSurface(target, automationProfile);
      } else {
        // Native reload acknowledges scheduling, so an old editor surface is not
        // evidence that the new JavaScript document has even started.
        await waitUntilValue(
          async () => {
            try {
              const status = await readResetStatus(target, automationProfile);
              return observedValue(status);
            } catch (error: unknown) {
              if (isRetryableElementLookupError(error)) {
                return retryableObservation(error);
              }
              throw error;
            }
          },
          (status) => {
            if (status.bootId !== pageBootBefore && status.state === 'failed') {
              throw new E2EResetFailedError(status);
            }
            return (
              status.bootId !== pageBootBefore &&
              status.engineId !== null &&
              (status.state === 'idle' || status.state === 'ready')
            );
          },
          { description: 'fresh editor JavaScript boot with a canvas engine' },
        );
        // Native publishes the engine before its first scene acknowledgement.
        await waitForExpectedBackend(target, automationProfile);
        await waitForCanvasRoot(target, automationProfile);
      }
      const driverAfter = automationSessionId();
      if (driverAfter !== driverBefore) {
        throw new Error(
          `Current-session reload replaced WebDriver session ${JSON.stringify(driverBefore)} with ${JSON.stringify(driverAfter)}`,
        );
      }
      if (bootBefore !== null) {
        const bootAfter = await nativeBootId();
        if (bootAfter !== bootBefore) {
          throw new Error(
            `Current-session reload replaced native boot ${JSON.stringify(bootBefore)} with ${JSON.stringify(bootAfter)}`,
          );
        }
      }
    },
    async close(): Promise<void> {
      await adapter.close();
    },
    async reset(): Promise<void> {
      await adapter.restartToPicker();
      await clearApplicationStorage(target, automationProfile, input);
      await replaceApplicationContext();
      const launcher = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        E2E_WORKSPACE_LAUNCHER_NAME,
      );
      await input.clickControl(launcher);
      const surface = await waitForApplicationSurface(
        target,
        automationProfile,
        'editor',
      );
      if (surface !== 'editor') {
        throw new Error('Cold E2E reset did not open the canonical workspace');
      }
    },
    async startFresh(): Promise<void> {
      await replaceApplicationContext();
    },
  };
}
