import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isCheckboxChecked,
  isRetryableElementLookupError,
} from "./element.js";
import { fixtureLabel, type E2EFixtureId } from "./fixture.js";
import type { Input } from "./input.js";
import type { Keyboard } from "./keyboard.js";
import type { E2ETarget } from "./target.js";
import { observedValue, retryableObservation, waitUntilValue } from "./wait.js";

export interface AppHarness {
  readonly keyboard: Keyboard;
  openFixture(fixture: E2EFixtureId): Promise<void>;
}

const BACKEND_NAMES = Object.freeze({
  wasm: "Canvas renderer: WASM",
  metal: "Canvas renderer: Metal",
  // PLACEHOLDER — the Android render-core backend does not exist yet
  // (`ANDROID_TARGET.renderer` is a documented placeholder). Kept so the record
  // stays exhaustive over the renderer union; revise the label when the Android
  // product renderer ships.
  "skia-gl": "Canvas renderer: Skia",
} satisfies Record<E2ETarget["renderer"], string>);

const PIXI_BACKEND_NAME = "Canvas renderer: Pixi";
const PREFERENCES_HEADER_NAME = "Preferences";
const ACCESSIBILITY_PREFERENCE_NAME = "Adapt canvas for screen readers";
const CANVAS_NAME = "Canvas";

async function waitForUniqueByName(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<WebdriverIO.Element> {
  const matches = await waitUntilValue(
    async () => {
      let current: readonly WebdriverIO.Element[];
      try {
        current = await findAllByAccessibleName(target, name, browser);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
      if (current.length > 1) {
        throw new Error(
          `Expected one accessible name ${JSON.stringify(name)}, found ${current.length}`,
        );
      }
      if (current.length === 0) {
        return retryableObservation(
          new Error(
            `Accessible name ${JSON.stringify(name)} is not materialized`,
          ),
        );
      }
      return observedValue(current);
    },
    (current) => current.length === 1,
    { description: `one accessible name ${JSON.stringify(name)}` },
  );
  const match = matches[0];
  if (match === undefined) {
    throw new Error(
      `Observable wait completed without accessible name ${JSON.stringify(name)}`,
    );
  }
  return match;
}

async function waitForExpectedBackend(
  target: Readonly<E2ETarget>,
): Promise<void> {
  const expectedName = BACKEND_NAMES[target.renderer];
  await waitUntilValue(
    async () => {
      let expected: readonly WebdriverIO.Element[];
      let pixi: readonly WebdriverIO.Element[];
      try {
        [expected, pixi] = await Promise.all([
          findAllByAccessibleName(target, expectedName, browser),
          findAllByAccessibleName(target, PIXI_BACKEND_NAME, browser),
        ]);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
      if (expected.length > 1) {
        throw new Error(
          `Expected one accessible name ${JSON.stringify(expectedName)}, found ${expected.length}`,
        );
      }
      if (pixi.length > 0) {
        throw new Error(
          `Canvas renderer Pixi is forbidden for target ${target.id}; expected ${expectedName}`,
        );
      }
      if (expected.length === 0) {
        return retryableObservation(
          new Error(
            `Backend diagnostic ${JSON.stringify(expectedName)} is not materialized`,
          ),
        );
      }
      return observedValue(expected.length);
    },
    (count) => count === 1,
    { description: `exact backend ${JSON.stringify(expectedName)}` },
  );
}

async function enableCanvasAccessibility(
  target: Readonly<E2ETarget>,
  input: Input,
): Promise<void> {
  let toggles = await findAllByAccessibleName(
    target,
    ACCESSIBILITY_PREFERENCE_NAME,
    browser,
  );
  if (toggles.length > 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(ACCESSIBILITY_PREFERENCE_NAME)}, found ${toggles.length}`,
    );
  }

  if (toggles.length === 0) {
    const header = await waitForUniqueByName(target, PREFERENCES_HEADER_NAME);
    await input.clickControl(header);
    toggles = [
      await waitForUniqueByName(target, ACCESSIBILITY_PREFERENCE_NAME),
    ];
  }

  const toggle = toggles[0];
  if (toggle === undefined) {
    throw new Error(
      `Missing accessibility preference ${JSON.stringify(ACCESSIBILITY_PREFERENCE_NAME)}`,
    );
  }
  if (!(await isCheckboxChecked(target, toggle))) {
    const currentToggle = await waitForUniqueByName(
      target,
      ACCESSIBILITY_PREFERENCE_NAME,
    );
    await input.clickControl(currentToggle);

    await waitUntilValue(
      async () => {
        let matches: readonly WebdriverIO.Element[];
        try {
          matches = await findAllByAccessibleName(
            target,
            ACCESSIBILITY_PREFERENCE_NAME,
            browser,
          );
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }

        if (matches.length > 1) {
          throw new Error(
            `Expected one accessible name ${JSON.stringify(ACCESSIBILITY_PREFERENCE_NAME)}, found ${matches.length}`,
          );
        }
        const current = matches[0];
        if (current === undefined) {
          return retryableObservation(
            new Error("Canvas accessibility preference is not materialized"),
          );
        }
        return observedValue(await isCheckboxChecked(target, current));
      },
      (enabled) => enabled,
      { description: "canvas accessibility preference to become enabled" },
    );
  }

  await waitForUniqueByName(target, CANVAS_NAME);
}

export function createApp(
  target: Readonly<E2ETarget>,
  input: Input,
): AppHarness {
  return Object.freeze({
    keyboard: input.keyboard,
    async openFixture(fixture: E2EFixtureId): Promise<void> {
      if (target.host === "web") await browser.url("/");

      const fixtureButton = await waitForUniqueByName(
        target,
        fixtureLabel(fixture),
      );
      await input.clickControl(fixtureButton);
      await waitForExpectedBackend(target);
      await enableCanvasAccessibility(target, input);
    },
  });
}
