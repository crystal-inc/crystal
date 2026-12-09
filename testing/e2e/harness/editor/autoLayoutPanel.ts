import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  findAllElements,
} from '../core/accessibility/element.ts';
import { observedValue, waitUntilValue } from '../core/wait.ts';
import type { Harness } from '../index.ts';

/**
 * The Auto Layout section of the properties panel, driven through its public
 * controls. Primary-axis spacing is either a Fixed gap (`Gap mode` offers the
 * retained number) or one of the three Auto distributions (`Spacing`).
 */
export type AutoLayoutSpacing = 'fixed' | 'between' | 'around' | 'evenly';
type AutoSpacing = Exclude<AutoLayoutSpacing, 'fixed'>;
type PanelHarness = Pick<Harness, 'editor'>;

const AUTO_SPACING_OPTION: Record<AutoSpacing, string> = {
  between: 'Between',
  around: 'Around',
  evenly: 'Evenly',
};

const PADDING_PAIRS = [
  'Padding left and right',
  'Padding top and bottom',
] as const;

// The Fixed option is labelled with the retained gap, formatted as the panel does.
function gapOptionLabel(gap: number): string {
  return String(Number(gap.toFixed(2)));
}

/** Choose Auto spacing, or return to the Fixed gap the frame retained. */
export async function setSpacing(
  harness: PanelHarness,
  spacing: AutoSpacing,
): Promise<void>;
export async function setSpacing(
  harness: PanelHarness,
  spacing: 'fixed',
  retainedGap: number,
): Promise<void>;
export async function setSpacing(
  harness: PanelHarness,
  spacing: AutoLayoutSpacing,
  retainedGap?: number,
): Promise<void> {
  if (spacing === 'fixed') {
    if (retainedGap === undefined) {
      throw new Error('Fixed spacing is chosen by its retained gap');
    }
    await (
      await harness.editor.property('Gap mode')
    ).chooseOption(gapOptionLabel(retainedGap));
  } else {
    await (
      await harness.editor.property('Spacing')
    ).chooseOption(AUTO_SPACING_OPTION[spacing]);
  }
  await waitForSpacing(harness, spacing);
}

/** Wait until the panel shows `spacing`; Auto spacing displays its gap as `Auto`. */
export async function waitForSpacing(
  harness: PanelHarness,
  spacing: AutoLayoutSpacing,
): Promise<void> {
  if (spacing === 'fixed') {
    await (await harness.editor.property('Gap mode')).waitForValue('fixed');
    await (await harness.editor.property('Spacing')).waitForValue('');
    return;
  }
  await (await harness.editor.property('Gap mode')).waitForValue('auto');
  await (await harness.editor.property('Spacing')).waitForValue(spacing);
  await (await harness.editor.property('Gap')).waitForValue('Auto');
}

/**
 * Prove Auto spacing still remembers its numeric gap: the Fixed option names
 * it and restores it, after which the same Auto spacing is chosen again.
 */
export async function expectRetainedGap(
  harness: PanelHarness,
  spacing: AutoSpacing,
  gap: number,
): Promise<void> {
  await setSpacing(harness, 'fixed', gap);
  await (
    await harness.editor.property('Gap')
  ).waitForValue(gapOptionLabel(gap));
  await setSpacing(harness, spacing);
}

/** Set all four paddings; each axis pair is its own history step. */
export async function setUniformPadding(
  harness: PanelHarness,
  padding: number,
): Promise<void> {
  for (const name of PADDING_PAIRS) {
    await (await harness.editor.property(name)).setNumber(padding);
  }
}

/** Wait until both combined padding pairs show the same single value. */
export async function waitForUniformPadding(
  harness: PanelHarness,
  padding: string,
): Promise<void> {
  for (const name of PADDING_PAIRS) {
    await (await harness.editor.property(name)).waitForValue(padding);
  }
}

type ChooserHarness = Pick<
  Harness,
  'editor' | 'input' | 'target' | 'automationProfile'
>;

const OPEN_OPTIONS = '[role="option"]';

async function openOptionLabels(): Promise<readonly string[]> {
  const options = await findAllElements<WebdriverIO.Element>(
    browser,
    OPEN_OPTIONS,
  );
  return Promise.all(
    options.map(async (option) => (await option.getText()).trim()),
  );
}

/**
 * Wait until the selected layer offers exactly `expected` sizing choices on one
 * axis, as its chooser lists them. A single choice renders no chooser at all,
 * so `['Fixed']` is an absent `Width sizing` / `Height sizing` control.
 */
export async function waitForSizingChoices(
  harness: ChooserHarness,
  axis: 'Width' | 'Height',
  expected: readonly string[],
): Promise<void> {
  const name = `${axis} sizing`;
  const single = expected.length === 1 && expected[0] === 'Fixed';
  await waitUntilValue(
    async () =>
      observedValue(
        (
          await findAllByAccessibleName(
            harness.target,
            harness.automationProfile,
            name,
            browser,
          )
        ).length,
      ),
    (count) => count === (single ? 0 : 1),
    {
      description: `${name} to ${single ? 'offer no chooser' : 'offer a chooser'}`,
    },
  );
  if (single) return;
  await (await harness.editor.property(name)).click();
  const labels = await waitUntilValue(
    async () => observedValue(await openOptionLabels()),
    (open) => open.length > 0,
    { description: `the ${name} chooser to list its options` },
  );
  await harness.input.keyboard.press('Escape');
  await waitUntilValue(
    async () => observedValue((await openOptionLabels()).length),
    (count) => count === 0,
    { description: `the ${name} chooser to close` },
  );
  if (JSON.stringify(labels) !== JSON.stringify(expected)) {
    throw new Error(
      `${name} offers ${JSON.stringify(labels)}, expected ${JSON.stringify(expected)}`,
    );
  }
}
