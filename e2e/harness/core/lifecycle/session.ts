import { browser } from "@wdio/globals";

import {
  sessionAdapterKey,
  type SessionAdapterKey,
} from "../runtime/adapters.ts";
import { waitForUniqueByAccessibleName } from "../accessibility/element.ts";
import type { PointerInput } from "../input/input.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";

/**
 * The visible launcher that clears the fixed E2E fixture workspace. Reset drives
 * the UI through this control — never a storage/IndexedDB backdoor — so the
 * cleared state is exactly what a user would produce.
 */
const RESET_FIXTURE_LAUNCHER_NAME = "Reset E2E fixture: single rectangle";

export interface Session {
  /** Bring the target to a fresh picker (web navigation / native relaunch). */
  launch(): Promise<void>;
  /** Reload the currently loaded application. */
  reload(): Promise<void>;
  /** End the driver session for this target. */
  close(): Promise<void>;
  /** Restart to the picker, then clear the fixture via its visible launcher. */
  reset(): Promise<void>;
}

interface SessionLifecycleAdapter {
  prepareFixturePicker(): Promise<void>;
  recoverFixturePicker(): Promise<void>;
  launch(): Promise<void>;
  reload(): Promise<void>;
  close(): Promise<void>;
  restartToPicker(): Promise<void>;
}

const SESSION_ADAPTERS: Record<SessionAdapterKey, SessionLifecycleAdapter> = {
  "web-navigation": {
    async prepareFixturePicker() {
      await browser.url("/");
    },
    async recoverFixturePicker() {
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
    async prepareFixturePicker() {
      // The embedded WebDriver session starts with the packaged app at the
      // picker and remains alive for all subsequent visible fixture resets.
    },
    async recoverFixturePicker() {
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
    async prepareFixturePicker() {
      // WDIO creates the Appium session and launches the packaged app at the
      // picker before the first spec command. Preserve that session so a spec
      // can bootstrap once, then use in-app fixture resets throughout.
    },
    async recoverFixturePicker() {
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

export async function prepareFixturePicker(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  await SESSION_ADAPTERS[
    sessionAdapterKey(target, automationProfile)
  ].prepareFixturePicker();
}

/** Recover a poisoned or unknown app state by relaunching at the fixture picker. */
export async function recoverFixturePicker(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  await SESSION_ADAPTERS[
    sessionAdapterKey(target, automationProfile)
  ].recoverFixturePicker();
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
        RESET_FIXTURE_LAUNCHER_NAME,
      );
      await input.clickControl(launcher);
    },
  });
}
