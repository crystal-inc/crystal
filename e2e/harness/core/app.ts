import { browser } from "@wdio/globals";

import { elementBounds, findAllByAccessibleName } from "./element.js";
import { clickBounds } from "./input.js";
import { createKeyboard, type Keyboard } from "./keyboard.js";
import type { E2ETarget } from "./target.js";
import { waitUntilValue } from "./wait.js";

export type FixtureName = "single-rectangle";

export interface AppHarness {
  readonly keyboard: Keyboard;
  openFixture(fixture: FixtureName): Promise<void>;
}

const FIXTURE_BUTTON_NAMES = Object.freeze({
  "single-rectangle": "Open E2E fixture: single rectangle",
} satisfies Record<FixtureName, string>);

const BACKEND_NAMES = Object.freeze({
  wasm: "Canvas renderer: WASM",
  metal: "Canvas renderer: Metal",
} satisfies Record<E2ETarget["renderer"], string>);

const PIXI_BACKEND_NAME = "Canvas renderer: Pixi";
const PREFERENCES_HEADER_NAME = "Preferences";
const ACCESSIBILITY_PREFERENCE_NAME = "Adapt canvas for screen readers";
const CANVAS_NAME = "Canvas";

async function waitForUniqueByName(name: string): Promise<WebdriverIO.Element> {
  const matches = await waitUntilValue(
    async () => {
      const current = await findAllByAccessibleName(name);
      if (current.length > 1) {
        throw new Error(
          `Expected one accessible name ${JSON.stringify(name)}, found ${current.length}`,
        );
      }
      return current;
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

async function waitForExpectedBackend(target: Readonly<E2ETarget>): Promise<void> {
  const expectedName = BACKEND_NAMES[target.renderer];
  await waitUntilValue(
    async () => {
      const [expected, pixi] = await Promise.all([
        findAllByAccessibleName(expectedName),
        findAllByAccessibleName(PIXI_BACKEND_NAME),
      ]);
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
      return expected.length;
    },
    (count) => count === 1,
    { description: `exact backend ${JSON.stringify(expectedName)}` },
  );
}

async function enableCanvasAccessibility(): Promise<void> {
  let toggles = await findAllByAccessibleName(ACCESSIBILITY_PREFERENCE_NAME);
  if (toggles.length > 1) {
    throw new Error(
      `Expected one accessible name ${JSON.stringify(ACCESSIBILITY_PREFERENCE_NAME)}, found ${toggles.length}`,
    );
  }

  if (toggles.length === 0) {
    const header = await waitForUniqueByName(PREFERENCES_HEADER_NAME);
    await clickBounds(await elementBounds(header));
    toggles = [await waitForUniqueByName(ACCESSIBILITY_PREFERENCE_NAME)];
  }

  const toggle = toggles[0];
  if (toggle === undefined) {
    throw new Error(
      `Missing accessibility preference ${JSON.stringify(ACCESSIBILITY_PREFERENCE_NAME)}`,
    );
  }
  if (!(await toggle.isSelected())) {
    const currentToggle = await waitForUniqueByName(ACCESSIBILITY_PREFERENCE_NAME);
    await clickBounds(await elementBounds(currentToggle));
  }

  await waitForUniqueByName(CANVAS_NAME);
}

export function createApp(target: Readonly<E2ETarget>): AppHarness {
  const keyboard = createKeyboard();
  return Object.freeze({
    keyboard,
    async openFixture(fixture: FixtureName): Promise<void> {
      if (target.host === "web") await browser.url("/");

      const fixtureButton = await waitForUniqueByName(
        FIXTURE_BUTTON_NAMES[fixture],
      );
      await clickBounds(await elementBounds(fixtureButton));
      await waitForExpectedBackend(target);
      await enableCanvasAccessibility();
    },
  });
}
