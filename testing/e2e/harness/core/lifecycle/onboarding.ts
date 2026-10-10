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

/** Complete a fresh fixture account's optional questions through the visible UI. */
export async function skipPendingAccountOnboarding(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
  input: Input,
): Promise<void> {
  while (true) {
    const form = await waitUntilValue(
      async () => {
        try {
          const forms = await findAllByAccessibleName(
            target,
            profile,
            'Account onboarding',
            browser,
          );
          if (forms.length > 1)
            throw new Error('Expected one account onboarding form');
          if (forms[0]) return observedValue(forms[0]);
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
                new Error(
                  'Account onboarding or workspace picker is not materialized',
                ),
              );
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error))
            return retryableObservation(error);
          throw error;
        }
      },
      () => true,
      { description: 'account onboarding or workspace picker' },
    );
    if (form === null) return;
    const question = await form.getText();
    const skip = await waitUntilValue(
      async () => {
        const controls = await findAllByAccessibleName(
          target,
          profile,
          'Skip',
          form,
        );
        if (controls.length > 1)
          throw new Error('Expected one onboarding Skip control');
        const control = controls[0];
        return observedValue(
          control && (await readElementEnabled(target, profile, control))
            ? control
            : null,
        );
      },
      (control) => control !== null,
      { description: 'enabled onboarding Skip control' },
    );
    if (skip === null)
      throw new Error('Onboarding Skip control is unavailable');
    await input.clickControl(skip);
    await waitUntilValue(
      async () => {
        const forms = await findAllByAccessibleName(
          target,
          profile,
          'Account onboarding',
          browser,
        );
        if (forms.length > 1)
          throw new Error('Expected one account onboarding form');
        return observedValue(forms[0] ? await forms[0].getText() : null);
      },
      (text) => text !== question,
      { description: 'onboarding to advance after Skip' },
    );
  }
}
