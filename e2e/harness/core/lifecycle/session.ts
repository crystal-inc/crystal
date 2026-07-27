import { browser } from "@wdio/globals";

import {
  sessionAdapterKey,
  type SessionAdapterKey,
} from "../runtime/adapters.ts";
import { waitForUniqueByAccessibleName } from "../accessibility/element.ts";
import type { PointerInput } from "../input/input.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import { E2E_WORKSPACE_LAUNCHER_NAME } from "./scenario.ts";

/**
 * The visible launcher that rebuilds the canonical E2E workspace. Reset drives
 * the UI through this control — never a storage/IndexedDB backdoor — so the
 * cleared state is exactly what a user would produce.
 */
export interface Session {
  /** Bring the target to a fresh picker (web navigation / native relaunch). */
  launch(): Promise<void>;
  /** Reload the currently loaded application. */
  reload(): Promise<void>;
  /** End the driver session for this target. */
  close(): Promise<void>;
  /** Restart to the picker, then rebuild the workspace through its launcher. */
  reset(): Promise<void>;
}

interface SessionLifecycleAdapter {
  prepareWorkspacePicker(): Promise<void>;
  recoverWorkspacePicker(): Promise<void>;
  launch(): Promise<void>;
  reload(): Promise<void>;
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
    async reload() {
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
    async reload() {
      await browser.refresh();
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
    async reload() {
      await browser.reloadSession();
    },
    async close() {
      await browser.deleteSession();
    },
    async restartToPicker() {
      await browser.reloadSession();
    },
  },
};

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
  return Object.freeze({
    async launch(): Promise<void> {
      await adapter.launch();
    },
    async reload(): Promise<void> {
      await adapter.reload();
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
  });
}
