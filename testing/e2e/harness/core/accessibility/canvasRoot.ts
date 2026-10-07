import { browser } from '@wdio/globals';

import { accessibilityAdapterKey } from '../runtime/adapters.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import type { E2ETarget } from '../runtime/target.ts';
import {
  findAllByAccessibleName,
  findAllElements,
  isRetryableElementLookupError,
  type AccessibleNameSearchRoot,
} from './element.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../wait.ts';

export const CANVAS_ACCESSIBLE_NAME = 'Canvas';
export const WEB_CANVAS_ROOT_SELECTOR =
  '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]';

export function findCanvasRoots<Element>(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  root: AccessibleNameSearchRoot<Element>,
): Promise<readonly Element[]> {
  return accessibilityAdapterKey(target, automationProfile) === 'web-aria'
    ? findAllElements(root, WEB_CANVAS_ROOT_SELECTOR)
    : findAllByAccessibleName(
        target,
        automationProfile,
        CANVAS_ACCESSIBLE_NAME,
        root,
      );
}

function requireUniqueCanvasRoot<Element>(
  matches: readonly Element[],
): Element {
  if (matches.length !== 1) {
    throw new Error(
      `Expected one canvas accessibility root, found ${matches.length}`,
    );
  }
  return matches[0]!;
}

export async function findCanvasRoot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WebdriverIO.Element> {
  return requireUniqueCanvasRoot(
    await findCanvasRoots(target, automationProfile, browser),
  );
}

export function waitForCanvasRoot(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<WebdriverIO.Element> {
  return waitUntilValue(
    async () => {
      try {
        const matches = await findCanvasRoots(
          target,
          automationProfile,
          browser,
        );
        if (matches.length > 1) {
          throw new Error(
            `Expected one canvas accessibility root, found ${matches.length}`,
          );
        }
        const match = matches[0];
        return match === undefined
          ? retryableObservation(
              new Error('Canvas accessibility root is not materialized'),
            )
          : observedValue(match);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    { description: 'one canvas accessibility root' },
  );
}
