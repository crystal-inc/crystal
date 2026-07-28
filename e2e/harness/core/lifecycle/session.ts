import { browser } from "@wdio/globals";

import {
  sessionAdapterKey,
  type SessionAdapterKey,
} from "../runtime/adapters.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from "../wait.ts";
import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from "../accessibility/element.ts";
import type { PointerInput } from "../input/input.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import { requireNativeRuntimeCommand } from "../../../services/nativeRuntime/runtimeCommands.ts";
import { E2E_WORKSPACE_LAUNCHER_NAME } from "./scenario.ts";
import {
  createSessionStorage,
  type SessionStorageHarness,
} from "./sessionStorage.ts";

/**
 * The visible launcher that rebuilds the canonical E2E workspace. Reset drives
 * the UI through this control — never a storage/IndexedDB backdoor — so the
 * cleared state is exactly what a user would produce.
 */
export interface Session {
  readonly storage: SessionStorageHarness;
  /** Bring the target to a fresh picker (web navigation / native relaunch). */
  launch(): Promise<void>;
  /** Reload the current document/WebView without replacing its session. */
  reloadCurrentSession(): Promise<void>;
  /** End the driver session for this target. */
  close(): Promise<void>;
  /** Restart to the picker, then rebuild the workspace through its launcher. */
  reset(): Promise<void>;
}

interface SessionLifecycleAdapter {
  prepareWorkspacePicker(): Promise<void>;
  recoverWorkspacePicker(): Promise<void>;
  launch(): Promise<void>;
  reloadCurrentSession(): Promise<void>;
  close(): Promise<void>;
  restartToPicker(): Promise<void>;
}

const SESSION_ADAPTERS: Record<SessionAdapterKey, SessionLifecycleAdapter> = {
  "web-navigation": {
    async prepareWorkspacePicker() {
      await browser.url("/");
    },
    async recoverWorkspacePicker() {
      await browser.url("/");
    },
    async launch() {
      await browser.url("/");
    },
    async reloadCurrentSession() {
      await browser.refresh();
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      await browser.url("/");
    },
  },
  "embedded-reset": {
    async prepareWorkspacePicker() {
      // The embedded WebDriver session starts with the packaged app at the
      // picker and remains alive for all subsequent visible fixture resets.
    },
    async recoverWorkspacePicker() {
      await browser.reloadSession();
    },
    async launch() {},
    async reloadCurrentSession() {
      requireNativeRuntimeCommand(browser, "glazeReloadMainWebview");
      await browser.glazeReloadMainWebview();
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      // The visible reset launcher is already mounted in the running app.
    },
  },
  "appium-relaunch": {
    async prepareWorkspacePicker() {
      // WDIO creates the Appium session and launches the packaged app at the
      // picker before the first spec command. Preserve that session so a spec
      // can bootstrap once, then use in-app fixture resets throughout.
    },
    async recoverWorkspacePicker() {
      await browser.reloadSession();
    },
    async launch() {
      await browser.reloadSession();
    },
    async reloadCurrentSession() {
      requireNativeRuntimeCommand(browser, "glazeReloadMainWebview");
      await browser.glazeReloadMainWebview();
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      await browser.reloadSession();
    },
  },
};

async function waitForApplicationSurface(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  await waitUntilValue(
    async () => {
      try {
        const canvas = await findAllByAccessibleName(
          target,
          automationProfile,
          "Canvas",
          browser,
        );
        if (canvas.length > 1) {
          throw new Error(
            `Expected one accessible name "Canvas", found ${canvas.length}`,
          );
        }
        if (canvas.length === 1) return observedValue("Canvas");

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
        if (launcher.length === 1) return observedValue("workspace picker");
        return retryableObservation(
          new Error("Application surface is not materialized"),
        );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: "application surface after current-session reload" },
  );
}

function automationSessionId(): string {
  const sessionId = browser.sessionId;
  if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
    throw new Error("WebDriver automation session ID is unavailable");
  }
  return sessionId;
}

async function nativeBootId(): Promise<string> {
  requireNativeRuntimeCommand(browser, "glazeGetNativeRuntimeIdentity");
  return (await browser.glazeGetNativeRuntimeIdentity()).bootId;
}

export async function prepareWorkspacePicker(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  await SESSION_ADAPTERS[
    sessionAdapterKey(target, automationProfile)
  ].prepareWorkspacePicker();
}

/** Recover a poisoned or unknown app state by relaunching at the workspace picker. */
export async function recoverWorkspacePicker(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  await SESSION_ADAPTERS[
    sessionAdapterKey(target, automationProfile)
  ].recoverWorkspacePicker();
}

export function createSession(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): Session {
  const adapter =
    SESSION_ADAPTERS[sessionAdapterKey(target, automationProfile)];
  const hasNativeRuntime = target.os === "macos";
  return {
    storage: createSessionStorage(target, automationProfile),
    async launch(): Promise<void> {
      await adapter.launch();
    },
    async reloadCurrentSession(): Promise<void> {
      const driverBefore = automationSessionId();
      const bootBefore = hasNativeRuntime ? await nativeBootId() : null;
      await adapter.reloadCurrentSession();
      await waitForApplicationSurface(target, automationProfile);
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
      const launcher = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        E2E_WORKSPACE_LAUNCHER_NAME,
      );
      await input.clickControl(launcher);
    },
  };
}
