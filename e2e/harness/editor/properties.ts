import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
} from "../core/accessibility/element.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
  type WaitObservation,
} from "../core/wait.ts";

/**
 * A property-panel control observed purely through its accessible role/name and
 * its VISIBLE value — never internal editor state. The single named control is
 * re-resolved on every read so it survives a property-panel re-render.
 */
export interface PropertyControl {
  /** The current visible value of the control. */
  value(): Promise<string>;
  /** Wait until the visible value equals `expected` (stale-retry tolerant). */
  waitForValue(expected: string): Promise<void>;
}

async function observeValue(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<WaitObservation<string>> {
  let matches: readonly WebdriverIO.Element[];
  try {
    matches = await findAllByAccessibleName(
      target,
      automationProfile,
      name,
      browser,
    );
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }

  if (matches.length > 1) {
    throw new Error(
      `Expected one property control ${JSON.stringify(name)}, found ${matches.length}`,
    );
  }
  const control = matches[0];
  if (control === undefined) {
    return retryableObservation(
      new Error(`Property control ${JSON.stringify(name)} is not materialized`),
    );
  }

  try {
    return observedValue(await control.getValue());
  } catch (error: unknown) {
    if (isRetryableElementLookupError(error))
      return retryableObservation(error);
    throw error;
  }
}

async function readValue(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<string> {
  const observation = await observeValue(target, automationProfile, name);
  if (observation.kind === "retryable") throw observation.error;
  return observation.value;
}

export async function createPropertyControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<PropertyControl> {
  if (name.trim().length === 0) {
    throw new Error("Property accessible name cannot be empty");
  }
  await readValue(target, automationProfile, name);

  return Object.freeze({
    value: () => readValue(target, automationProfile, name),
    async waitForValue(expected: string): Promise<void> {
      await waitUntilValue(
        () => observeValue(target, automationProfile, name),
        (value) => value === expected,
        {
          description: `property ${JSON.stringify(name)} to equal ${JSON.stringify(expected)}`,
        },
      );
    },
  });
}
