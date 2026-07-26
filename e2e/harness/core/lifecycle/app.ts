import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isCheckboxChecked,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from "../accessibility/element.ts";
import { fixtureLabel, type E2EFixtureId } from "./fixture.ts";
import type { Input } from "../input/input.ts";
import type { Keyboard } from "../input/keyboard.ts";
import { prepareFixturePicker, recoverFixturePicker } from "./session.ts";
import {
  E2EResetFailedError,
  findResetControl,
  openFixtureWithRecovery,
  readResetStatus,
  runCheapFixtureReset,
  type E2EResetStatus,
} from "./reset.ts";
import { recordLifecycleReport } from "../../../reporting/failureArtifacts/state.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import {
  observedValue,
  retryableObservation,
  waitUntil,
  waitUntilValue,
} from "../wait.ts";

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

const PREFERENCES_HEADER_NAME = "Preferences";
const ACCESSIBILITY_PREFERENCE_NAME = "Adapt canvas for screen readers";
const CANVAS_NAME = "Canvas";

function lifecycleError(error: unknown): Readonly<Record<string, unknown>> {
  if (error instanceof E2EResetFailedError) {
    return {
      name: error.name,
      message: error.message,
      status: error.status,
    };
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { name: "UnknownError", message: String(error) };
}

async function waitForExpectedBackend(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<void> {
  const expectedName = BACKEND_NAMES[target.renderer];
  await waitUntilValue(
    async () => {
      let expected: readonly WebdriverIO.Element[];
      try {
        expected = await findAllByAccessibleName(
          target,
          automationProfile,
          expectedName,
          browser,
        );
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
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): Promise<void> {
  let toggles = await findAllByAccessibleName(
    target,
    automationProfile,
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
      automationProfile,
      PREFERENCES_HEADER_NAME,
    );
    await input.clickControl(header);
    toggles = [
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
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
  if (!(await isCheckboxChecked(target, automationProfile, toggle))) {
    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        ACCESSIBILITY_PREFERENCE_NAME,
      ),
    );

    // Re-resolve the unique toggle each poll (the click may re-render it) and
    // wait until it reports checked.
    await waitUntil(
      async () =>
        isCheckboxChecked(
          target,
          automationProfile,
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            ACCESSIBILITY_PREFERENCE_NAME,
          ),
        ),
      { description: "canvas accessibility preference to become enabled" },
    );
  }

  await waitForUniqueByAccessibleName(target, automationProfile, CANVAS_NAME);
}

export function createApp(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): AppHarness {
  return Object.freeze({
    keyboard: input.keyboard,
    async openFixture(fixture: E2EFixtureId): Promise<void> {
      let resetReport: E2EResetStatus | null = null;
      let cheapFailure: Readonly<Record<string, unknown>> | null = null;
      recordLifecycleReport({
        mode: "starting",
        fixtureId: fixture,
        reset: null,
      });
      try {
        const openFromPicker = async (): Promise<void> => {
          const fixtureButton = await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            fixtureLabel(fixture),
          );
          await input.clickControl(fixtureButton);
          await waitForExpectedBackend(target, automationProfile);
          await enableCanvasAccessibility(target, automationProfile, input);
          // This is also the post-cold handshake for the lazily loaded reset
          // controls, preventing the next test from racing their mount.
          resetReport = await readResetStatus(target, automationProfile);
        };
        const mode = await openFixtureWithRecovery({
          async tryCheap() {
            const control = await findResetControl(
              target,
              automationProfile,
              fixture,
            );
            if (!control) return false;
            resetReport = await runCheapFixtureReset(
              target,
              automationProfile,
              input,
              fixture,
              control,
            );
            await waitForExpectedBackend(target, automationProfile);
            await waitForUniqueByAccessibleName(
              target,
              automationProfile,
              CANVAS_NAME,
            );
            return true;
          },
          onCheapFailure(error) {
            cheapFailure = lifecycleError(error);
            if (error instanceof E2EResetFailedError) {
              resetReport = error.status;
            }
          },
          async cold() {
            await prepareFixturePicker(target, automationProfile);
            await openFromPicker();
          },
          async recover() {
            await recoverFixturePicker(target, automationProfile);
            await openFromPicker();
          },
        });
        recordLifecycleReport({
          mode,
          fixtureId: fixture,
          reset: resetReport,
          cheapFailure,
        });
      } catch (error) {
        recordLifecycleReport({
          mode: "failed",
          fixtureId: fixture,
          reset: resetReport,
          cheapFailure,
          error: lifecycleError(error),
        });
        throw error;
      }
    },
  });
}
