import { browser } from "@wdio/globals";

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from "../accessibility/element.ts";
import {
  E2E_WORKSPACE_LAUNCHER_NAME,
  prepareScenarioLabel,
  type PrepareScenarioOptions,
  type E2EScenarioId,
} from "./scenario.ts";
import type { Input } from "../input/input.ts";
import type { Keyboard } from "../input/keyboard.ts";
import {
  prepareWorkspacePicker,
  recoverApplicationSurface,
} from "./session.ts";
import {
  E2EResetFailedError,
  findScenarioControl,
  prepareScenarioWithRecovery,
  runCheapScenarioReset,
  type E2EResetStatus,
} from "./reset.ts";
import { recordLifecycleReport } from "../../../reporting/failureArtifacts/state.ts";
import type { E2ETarget } from "../runtime/target.ts";
import type { AutomationProfile } from "../runtime/automationProfile.ts";
import { createSession, type Session } from "./session.ts";
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from "../wait.ts";

export interface AppHarness {
  readonly keyboard: Keyboard;
  readonly session: Session;
  prepareScenario(
    scenario: E2EScenarioId,
    options?: PrepareScenarioOptions,
  ): Promise<void>;
}

const BACKEND_NAMES = {
  wasm: "Canvas renderer: WASM",
  metal: "Canvas renderer: Metal",
  // PLACEHOLDER — the Android render-core backend does not exist yet
  // (`ANDROID_TARGET.renderer` is a documented placeholder). Kept so the record
  // stays exhaustive over the renderer union; revise the label when the Android
  // product renderer ships.
  "skia-gl": "Canvas renderer: Skia",
} satisfies Record<E2ETarget["renderer"], string>;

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

export function createApp(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): AppHarness {
  return {
    keyboard: input.keyboard,
    session: createSession(target, automationProfile, input),
    async prepareScenario(
      scenario: E2EScenarioId,
      options: PrepareScenarioOptions = {},
    ): Promise<void> {
      let resetReport: E2EResetStatus | null = null;
      let cheapFailure: Readonly<Record<string, unknown>> | null = null;
      recordLifecycleReport({
        mode: "starting",
        scenarioId: scenario,
        reset: null,
      });
      try {
        const resetFromEditor = async (): Promise<void> => {
          const control = await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            prepareScenarioLabel(
              scenario,
              options.sessionStorage ?? "clear",
            ),
          );
          resetReport = await runCheapScenarioReset(
            target,
            automationProfile,
            input,
            scenario,
            control,
            options,
          );
          await waitForExpectedBackend(target, automationProfile);
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            CANVAS_NAME,
          );
        };
        const openFromPicker = async (): Promise<void> => {
          const workspaceButton = await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            E2E_WORKSPACE_LAUNCHER_NAME,
          );
          await input.clickControl(workspaceButton);
          await waitForExpectedBackend(target, automationProfile);
          await resetFromEditor();
        };
        const mode = await prepareScenarioWithRecovery({
          async tryCheap() {
            const control = await findScenarioControl(
              target,
              automationProfile,
              scenario,
              options.sessionStorage ?? "clear",
            );
            if (!control) return false;
            resetReport = await runCheapScenarioReset(
              target,
              automationProfile,
              input,
              scenario,
              control,
              options,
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
            await prepareWorkspacePicker(target, automationProfile);
            await openFromPicker();
          },
          async recover() {
            const surface = await recoverApplicationSurface(
              target,
              automationProfile,
            );
            if (surface === "picker") {
              await openFromPicker();
            } else {
              await resetFromEditor();
            }
          },
        });
        recordLifecycleReport({
          mode,
          scenarioId: scenario,
          reset: resetReport,
          cheapFailure,
        });
      } catch (error) {
        recordLifecycleReport({
          mode: "failed",
          scenarioId: scenario,
          reset: resetReport,
          cheapFailure,
          error: lifecycleError(error),
        });
        throw error;
      }
    },
  };
}
