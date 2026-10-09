import { browser } from '@wdio/globals';

import { findAllByAccessibleName } from '../core/accessibility/element.ts';
import type { ControlActivationOptions } from '../core/input/controlActivation.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';

export const MAIN_LAYERS_ACCESSIBLE_NAME = 'Main layers';

/**
 * The Inspector's scroll viewport, named so a control inside it can be brought
 * into view before it is clicked.
 *
 * Only a named container is ever scrolled — a wheel dispatched at "the window"
 * lands wherever the control happens to be, which for anything outside a panel
 * is the document. So every caller reaching for a control that lives in the
 * Inspector says so here, and nothing else guesses.
 *
 * Empty off the Mac2 profile: the others resolve a control's geometry from the
 * document, where nothing has scrolled away from the driver.
 */
export function inspectorScrollContainer(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Pick<ControlActivationOptions, 'scrollContainer'>> {
  return panelScrollContainer(target, automationProfile, 'Inspector');
}

/** The layers panel's scroll viewport — the sibling of the Inspector's. */
export function sidebarScrollContainer(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<Pick<ControlActivationOptions, 'scrollContainer'>> {
  return panelScrollContainer(
    target,
    automationProfile,
    MAIN_LAYERS_ACCESSIBLE_NAME,
  );
}

async function panelScrollContainer(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<Pick<ControlActivationOptions, 'scrollContainer'>> {
  if (automationProfile.id !== 'macos-mac2') return {};
  const panels = await findAllByAccessibleName(
    target,
    automationProfile,
    name,
    browser,
  );
  if (panels.length !== 1 || panels[0] === undefined) {
    throw new Error(
      `Expected one ${name} scroll viewport, found ${panels.length}`,
    );
  }
  return { scrollContainer: panels[0] };
}
