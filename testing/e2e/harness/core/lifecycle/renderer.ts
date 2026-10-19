import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  isRetryableElementLookupError,
} from '../accessibility/element.ts';
import type { E2ETarget } from '../runtime/target.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../wait.ts';

const BACKEND_NAMES = {
  wasm: 'Canvas renderer: WASM',
  metal: 'Canvas renderer: Metal',
  // PLACEHOLDER — the Android render-core backend does not exist yet
  // (`ANDROID_TARGET.renderer` is a documented placeholder). Kept so the record
  // stays exhaustive over the renderer union; revise the label when the Android
  // product renderer ships.
  'skia-gl': 'Canvas renderer: Skia',
} satisfies Record<E2ETarget['renderer'], string>;

export async function waitForExpectedBackend(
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
