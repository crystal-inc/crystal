import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isCheckboxChecked,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from "./element.js";
import { fixtureLabel, type E2EFixtureId } from "./fixture.js";
import type { Input } from "./input.js";
import type { Keyboard } from "./keyboard.js";
import { prepareFixturePicker } from "./session.js";
import type { E2ETarget } from "./target.js";
import {
  observedValue,
  retryableObservation,
  waitUntil,
  waitUntilValue,
} from "./wait.js";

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
    const header = await waitForUniqueByAccessibleName(
      target,
      PREFERENCES_HEADER_NAME,
    );
    await input.clickControl(header);
    toggles = [
      await waitForUniqueByAccessibleName(
        target,
        ACCESSIBILITY_PREFERENCE_NAME,
      ),
    ];
  }

  const toggle = toggles[0];
  if (toggle === undefined) {
    throw new Error(
      `Missing accessibility preference ${JSON.stringify(ACCESSIBILITY_PREFERENCE_NAME)}`,
    );
  }
  if (!(await isCheckboxChecked(target, toggle))) {
    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        ACCESSIBILITY_PREFERENCE_NAME,
      ),
    );

    // Re-resolve the unique toggle each poll (the click may re-render it) and
    // wait until it reports checked.
    await waitUntil(
      async () =>
        isCheckboxChecked(
          target,
          await waitForUniqueByAccessibleName(
            target,
            ACCESSIBILITY_PREFERENCE_NAME,
          ),
        ),
      { description: "canvas accessibility preference to become enabled" },
    );
  }

  await waitForUniqueByAccessibleName(target, CANVAS_NAME);
}

export function createApp(
  target: Readonly<E2ETarget>,
  input: Input,
): AppHarness {
  return Object.freeze({
    keyboard: input.keyboard,
    async openFixture(fixture: E2EFixtureId): Promise<void> {
      await prepareFixturePicker(target);

      const fixtureButton = await waitForUniqueByAccessibleName(
        target,
        fixtureLabel(fixture),
      );
      await input.clickControl(fixtureButton);
      await waitForExpectedBackend(target);
      await enableCanvasAccessibility(target, input);
    },
  });
}
