import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
} from "./element.js";
import type { PointerInput } from "./input.js";
import type { E2ETarget } from "./target.js";
import { observedValue, retryableObservation, waitUntilValue } from "./wait.js";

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

async function restartToPicker(target: Readonly<E2ETarget>): Promise<void> {
  // Web navigates back to the picker route; native has no in-app URL, so a
  // session relaunch is the equivalent fresh start.
  if (target.host === "web") {
    await browser.url("/");
    return;
  }
  await browser.reloadSession();
}

async function waitForLauncher(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<WebdriverIO.Element> {
  return waitUntilValue(
    async () => {
      let matches: readonly WebdriverIO.Element[];
      try {
        matches = await findAllByAccessibleName(target, name, browser);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
      if (matches.length > 1) {
        throw new Error(
          `Expected one accessible name ${JSON.stringify(name)}, found ${matches.length}`,
        );
      }
      const control = matches[0];
      if (control === undefined) {
        return retryableObservation(
          new Error(`Accessible name ${JSON.stringify(name)} is not materialized`),
        );
      }
      return observedValue(control);
    },
    () => true,
    { description: `launcher ${JSON.stringify(name)}` },
  );
}

export function createSession(
  target: Readonly<E2ETarget>,
  input: PointerInput,
): Session {
  return Object.freeze({
    async launch(): Promise<void> {
      if (target.host === "web") {
        await browser.url("/");
        return;
      }
      await browser.reloadSession();
    },
    async reload(): Promise<void> {
      if (target.host === "web") {
        await browser.refresh();
        return;
      }
      await browser.reloadSession();
    },
    async close(): Promise<void> {
      await browser.deleteSession();
    },
    async reset(): Promise<void> {
      await restartToPicker(target);
      const launcher = await waitForLauncher(target, RESET_FIXTURE_LAUNCHER_NAME);
      await input.clickControl(launcher);
    },
  });
}
