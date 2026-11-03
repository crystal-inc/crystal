import { browser } from '@wdio/globals';
import { createHarness } from '../index.ts';
import {
  findAllByAccessibleName,
  matchesAccessibleRole,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';
import { TEAMS_TIMEOUT } from './constants.ts';

/** Explicit visibility action, separate from passive questionnaire observation. */
export async function scrollOnboardingSkipIntoView(
  driver: WebdriverIO.Browser,
): Promise<void> {
  const harness = createHarness();
  if (driver !== browser || harness.automationProfile.id !== 'macos-mac2') {
    await driver
      .$(
        '//main[@aria-label="Get started with Crystal"]//form[@aria-label="Account onboarding"]//button[normalize-space(.)="Skip"]',
      )
      .scrollIntoView({ block: 'center', inline: 'nearest' });
    return;
  }
  const container = await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Get started with Crystal',
    { timeout: TEAMS_TIMEOUT },
  );
  const matches = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Skip',
    container,
  );
  const roles = await Promise.all(
    matches.map((element) =>
      matchesAccessibleRole(
        harness.target,
        harness.automationProfile,
        element,
        ['button'],
      ),
    ),
  );
  const buttons = matches.filter((_, index) => roles[index] === true);
  if (buttons.length !== 1 || !buttons[0])
    throw new Error(
      'Onboarding must expose exactly one Skip button before scrolling',
    );
  const bounds = await driver.getElementRect(buttons[0].elementId);
  requireNativeRuntimeCommand(driver, 'crystalScrollAccessibleControlIntoView');
  await driver.crystalScrollAccessibleControlIntoView({
    controlName: 'Skip',
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  });
}
