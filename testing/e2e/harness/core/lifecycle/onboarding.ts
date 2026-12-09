import { browser } from '@wdio/globals';
import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  readElementEnabled,
} from '../accessibility/element.ts';
import type { Input } from '../input/input.ts';
import type { E2ETarget } from '../runtime/target.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../wait.ts';
import { E2E_WORKSPACE_LAUNCHER_NAME } from './scenario.ts';

/** The editor control that ends a pending account onboarding (the toolbar's way out). */
export const SKIP_ONBOARDING_CONTROL = 'Skip questions';

/**
 * A fresh fixture account whose onboarding is still pending is taken into its first file, where
 * the onboarding runs on the canvas. Skip it through the visible toolbar control, then return to
 * the dashboard through the editor's own control, where the workspace launcher lives.
 */
export async function skipPendingAccountOnboarding(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
  input: Input,
): Promise<void> {
  const skip = await waitUntilValue(
    async () => {
      try {
        const controls = await findAllByAccessibleName(
          target,
          profile,
          SKIP_ONBOARDING_CONTROL,
          browser,
        );
        if (controls.length > 1)
          throw new Error('Expected one onboarding Skip questions control');
        const control = controls[0];
        if (control)
          return observedValue<WebdriverIO.Element | null>(
            (await readElementEnabled(target, profile, control))
              ? control
              : null,
          );
        const launchers = await findAllByAccessibleName(
          target,
          profile,
          E2E_WORKSPACE_LAUNCHER_NAME,
          browser,
        );
        if (launchers.length > 1)
          throw new Error('Expected one E2E workspace launcher');
        return launchers.length === 1
          ? observedValue<WebdriverIO.Element | null>(null)
          : retryableObservation(
              new Error('Onboarding or workspace picker is not materialized'),
            );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error))
          return retryableObservation(error);
        throw error;
      }
    },
    () => true,
    { description: 'pending onboarding or workspace picker' },
  );
  if (skip === null) return;
  await input.clickControl(skip);
  await waitUntilValue(
    async () =>
      observedValue(
        (
          await findAllByAccessibleName(
            target,
            profile,
            SKIP_ONBOARDING_CONTROL,
            browser,
          )
        ).length,
      ),
    (count) => count === 0,
    { description: 'onboarding to finish after Skip questions' },
  );
  const dashboard = await waitUntilValue(
    async () => {
      const controls = await findAllByAccessibleName(
        target,
        profile,
        'Go to dashboard',
        browser,
      );
      return observedValue(controls[0] ?? null);
    },
    (control) => control !== null,
    { description: 'the editor’s Go to dashboard control' },
  );
  if (dashboard === null) throw new Error('Go to dashboard is unavailable');
  await input.clickControl(dashboard);
}
