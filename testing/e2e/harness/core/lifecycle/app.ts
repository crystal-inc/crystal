import { skipPendingAccountOnboarding } from './onboarding.ts';

import { waitForUniqueByAccessibleName } from '../accessibility/element.ts';
import { waitForCanvasRoot } from '../accessibility/canvasRoot.ts';
import {
  E2E_WORKSPACE_LAUNCHER_NAME,
  type PrepareScenarioOptions,
  type E2EScenarioId,
} from './scenario.ts';
import type { Input } from '../input/input.ts';
import type { Keyboard } from '../input/keyboard.ts';
import {
  prepareWorkspacePicker,
  recoverApplicationSurface,
} from './session.ts';
import {
  E2EResetFailedError,
  findScenarioControl,
  prepareScenarioWithRecovery,
  runCheapScenarioReset,
  type E2EResetStatus,
} from './reset.ts';
import { recordLifecycleReport } from '../../../reporting/failureArtifacts/state.ts';
import type { E2ETarget } from '../runtime/target.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import { createSession, type Session } from './session.ts';
import { waitForExpectedBackend } from './renderer.ts';

export interface AppHarness {
  readonly keyboard: Keyboard;
  readonly session: Session;
  prepareScenario(
    scenario: E2EScenarioId,
    options?: PrepareScenarioOptions,
  ): Promise<void>;
}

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
  return { name: 'UnknownError', message: String(error) };
}

export function createApp(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): AppHarness {
  const session = createSession(target, automationProfile, input);
  const app: AppHarness = {
    keyboard: input.keyboard,
    session: {
      ...session,
      async reset() {
        await session.reset();
        // Cold storage does not erase the authoritative document. Reset its
        // hydrated history through the same ready editor control as any scenario.
        await app.prepareScenario('empty');
      },
    },
    async prepareScenario(
      scenario: E2EScenarioId,
      options: PrepareScenarioOptions = {},
    ): Promise<void> {
      let resetReport: E2EResetStatus | null = null;
      let cheapFailure: Readonly<Record<string, unknown>> | null = null;
      recordLifecycleReport({
        mode: 'starting',
        scenarioId: scenario,
        reset: null,
      });
      try {
        const resetFromEditor = async (): Promise<void> => {
          resetReport = await runCheapScenarioReset(
            target,
            automationProfile,
            input,
            scenario,
            options,
          );
          await waitForExpectedBackend(target, automationProfile);
          await waitForCanvasRoot(target, automationProfile);
        };
        const openFromPicker = async (): Promise<void> => {
          await skipPendingAccountOnboarding(target, automationProfile, input);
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
              options.sessionStorage ?? 'clear',
            );
            if (!control) return false;
            resetReport = await runCheapScenarioReset(
              target,
              automationProfile,
              input,
              scenario,
              options,
            );
            await waitForExpectedBackend(target, automationProfile);
            await waitForCanvasRoot(target, automationProfile);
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
            if (surface === 'picker') {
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
          mode: 'failed',
          scenarioId: scenario,
          reset: resetReport,
          cheapFailure,
          error: lifecycleError(error),
        });
        throw error;
      }
    },
  };
  return app;
}
