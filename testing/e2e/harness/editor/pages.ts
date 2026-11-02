import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
  readElementSelected,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type { PointerInput } from '../core/input/input.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';

export function createPageActions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
): { selectPage(name: string): Promise<void> } {
  const resolveTab = async (name: string) => {
    const pages = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      'Open views',
    );
    const matches = await findAllByAccessibleName(
      target,
      automationProfile,
      name,
      pages,
    );
    const actionable = (
      await Promise.all(
        matches.map(async (match) => ({
          match,
          isTab:
            accessibilityAdapterKey(target, automationProfile) === 'web-aria'
              ? (await match.getAttribute('role')) === 'tab'
              : (await match.getTagName()).toLowerCase() ===
                'xcuielementtypetab',
        })),
      )
    )
      .filter(({ isTab }) => isTab)
      .map(({ match }) => match);
    if (actionable.length !== 1 || actionable[0] === undefined) {
      throw new Error(
        `Expected one page tab ${JSON.stringify(name)}, found ${actionable.length}`,
      );
    }
    return actionable[0];
  };
  return {
    async selectPage(name: string): Promise<void> {
      if (name.trim().length === 0) {
        throw new Error('Page accessible name cannot be empty');
      }
      await input.clickControl(await resolveTab(name));
      await waitUntilValue(
        async () => {
          try {
            return observedValue(
              await readElementSelected(
                target,
                automationProfile,
                await resolveTab(name),
              ),
            );
          } catch (error) {
            if (isRetryableElementLookupError(error))
              return retryableObservation(error);
            throw error;
          }
        },
        (selected) => selected,
        { description: `page tab ${JSON.stringify(name)} to become selected` },
      );
    },
  };
}
