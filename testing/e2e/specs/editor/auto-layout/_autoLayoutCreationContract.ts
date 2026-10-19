import { expect } from '@wdio/globals';
import { waitForAbsentByAccessibleName } from '../../../harness/core/accessibility/element.ts';
import {
  waitForSpacing,
  waitForUniformPadding,
} from '../../../harness/editor/autoLayoutPanel.ts';
import type { Harness } from '../../../harness/index.ts';

/** Keep the authored subject visible, then observe geometry at exactly100%. */
async function fitSelectedAt100(harness: Harness): Promise<void> {
  await (
    await harness.editor.property(await harness.editor.zoomLabel())
  ).click();
  await (await harness.editor.property('Fit selection')).click();
  await harness.input.keyboard.press('Escape');
  await harness.input.keyboard.press('Meta+0');
  expect(await harness.editor.zoomLabel()).toBe('Open view options, 100%');
}

async function expectNewWrapper(
  harness: Harness,
  sizing: readonly ['hug' | 'fixed', 'hug' | 'fixed'],
): Promise<void> {
  await (await harness.editor.property('Width sizing')).waitForValue(sizing[0]);
  await (
    await harness.editor.property('Height sizing')
  ).waitForValue(sizing[1]);
  await waitForUniformPadding(harness, '0');
  await (await harness.editor.property('Clip content')).waitForValue('false');
  expect(await harness.editor.appearance('fill').count()).toBe(0);
}

/** CRY-276: existing-host inference, nonrecursive creation and real Auto. */
export async function checkCreationContract(harness: Harness): Promise<void> {
  await harness.editor.selectLayerPath(['AL Inferred Host']);
  await fitSelectedAt100(harness);
  const before = await (await harness.editor.node('AL Inferred Host')).bounds();
  await harness.input.keyboard.press('Shift+a');
  await (await harness.editor.property('Width sizing')).waitForValue('hug');
  await (await harness.editor.property('Height sizing')).waitForValue('hug');
  await (
    await harness.editor.property('Padding left and right')
  ).waitForValue('99');
  await (
    await harness.editor.property('Padding top and bottom')
  ).waitForValue('126');
  await (await harness.editor.property('Gap')).waitForValue('10');
  await (await harness.editor.property('Clip content')).waitForValue('true');
  expect(await harness.editor.appearance('fill').count()).toBe(1);
  expect(
    await (await harness.editor.node('AL Inferred Host')).localSize(),
  ).toEqual({ width: 298, height: 292 });
  const after = await (await harness.editor.node('AL Inferred Host')).bounds();
  expect(after.x).toBe(before.x);
  expect(after.y).toBe(before.y);
  await harness.editor.selectLayerPath([
    'AL Inferred Host',
    'AL Inferred Inner',
  ]);
  await harness.editor.waitForPosition({ x: 99, y: 126 });
  expect(
    await (await harness.editor.node('AL Inferred Inner')).localSize(),
  ).toEqual({ width: 100, height: 40 });
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Gap',
  );
  await harness.editor.selectLayerPath([
    'AL Inferred Host',
    'AL Inferred Inner',
    'AL Inferred Leaf',
  ]);
  await harness.editor.waitForPosition({ x: 10, y: 10 });

  // The panel enters the very same creation policy as the keyboard command.
  await harness.editor.selectLayerPath(['AL Inferred Host']);
  await harness.input.keyboard.press('Alt+Shift+a');
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Gap',
  );
  await (await harness.editor.property('Horizontal layout')).click();
  await (await harness.editor.property('Width sizing')).waitForValue('hug');
  await (await harness.editor.property('Height sizing')).waitForValue('hug');
  await (
    await harness.editor.property('Padding left and right')
  ).waitForValue('99');
  await (
    await harness.editor.property('Padding top and bottom')
  ).waitForValue('126');
  expect(
    await (await harness.editor.node('AL Inferred Host')).localSize(),
  ).toEqual({ width: 298, height: 292 });

  // The same one-child creation contract also applies to an outer wrapper
  // around an existing AL host; its inner settings must not be rewritten.
  await harness.editor.selectLayerPath(['AL Inferred Host']);
  await harness.input.keyboard.press('Shift+a');
  const [outer] = await harness.editor.selectedNames();
  expect(outer).toBeDefined();
  expect(outer).not.toBe('AL Inferred Host');
  if (!outer) throw new Error('Missing outer Auto Layout wrapper');
  await expectNewWrapper(harness, ['hug', 'hug']);
  await (await harness.editor.property('Gap')).waitForValue('10');
  await harness.editor.selectLayerPath([outer, 'AL Inferred Host']);
  await (
    await harness.editor.property('Padding left and right')
  ).waitForValue('99');
  await (
    await harness.editor.property('Padding top and bottom')
  ).waitForValue('126');
  expect(
    await (await harness.editor.node('AL Inferred Host')).localSize(),
  ).toEqual({ width: 298, height: 292 });

  for (const sample of [
    {
      direction: 'Row',
      sizing: ['fixed', 'hug'],
      size: { width: 160, height: 20 },
      axis: 'x',
    },
    {
      direction: 'Column',
      sizing: ['hug', 'fixed'],
      size: { width: 20, height: 160 },
      axis: 'y',
    },
  ] as const) {
    const names = [1, 2, 3].map(
      (index) => `AL Contract ${sample.direction} ${index}`,
    );
    await harness.editor.selectLayerPath([names[0]!]);
    for (const name of names.slice(1))
      await harness.editor.addLayerPathToSelection([name]);
    await harness.editor.waitForSelectedNames(names);
    await fitSelectedAt100(harness);
    await harness.input.keyboard.press('Shift+a');
    const wrapper = `AL Auto ${sample.direction}`;
    await harness.editor.renameSelectedLayer(wrapper);
    await expectNewWrapper(harness, sample.sizing);
    await waitForSpacing(harness, 'between');
    expect(await (await harness.editor.node(wrapper)).localSize()).toEqual(
      sample.size,
    );
    const bounds = await Promise.all(
      names.map(async (name) => (await harness.editor.node(name)).bounds()),
    );
    // Original gaps20 and80 become equal50 without adding any padding.
    expect(bounds[1]![sample.axis] - bounds[0]![sample.axis]).toBe(70);
    expect(bounds[2]![sample.axis] - bounds[1]![sample.axis]).toBe(70);
    expect(
      await harness.editor.layerTreeOrder(names.map((name) => [wrapper, name])),
    ).toEqual([...names].reverse());
  }
}

/** CRY-276: distinct immediate parents never collapse into a global wrapper. */
export async function checkScopedCreationContract(
  harness: Harness,
): Promise<void> {
  await harness.editor.selectLayerPath(['AL Scope A', 'AL Scope A Child 1']);
  await harness.editor.addLayerPathToSelection([
    'AL Scope A',
    'AL Scope A Child 2',
  ]);
  await harness.editor.addLayerPathToSelection([
    'AL Scope B',
    'AL Scope B Child',
  ]);
  await harness.editor.waitForSelectedNames([
    'AL Scope A Child 1',
    'AL Scope A Child 2',
    'AL Scope B Child',
  ]);
  await harness.input.keyboard.press('Shift+a');
  const selected = await harness.editor.selectedNames();
  expect(selected).toHaveLength(2);
  expect(selected).toContain('AL Scope B Child');
  const wrapper = selected.find((name) => name !== 'AL Scope B Child');
  if (!wrapper) throw new Error('Missing scope-local sibling wrapper');
  await harness.editor.selectLayerPath(['AL Scope A', wrapper]);
  await expectNewWrapper(harness, ['fixed', 'hug']);
  await waitForSpacing(harness, 'between');
  expect(await (await harness.editor.node(wrapper)).localSize()).toEqual({
    width: 90,
    height: 20,
  });
  expect(
    await harness.editor.layerTreeOrder([
      ['AL Scope A', wrapper, 'AL Scope A Child 1'],
      ['AL Scope A', wrapper, 'AL Scope A Child 2'],
    ]),
  ).toEqual(['AL Scope A Child 2', 'AL Scope A Child 1']);
  await harness.editor.selectLayerPath(['AL Scope B', 'AL Scope B Child']);
  await (await harness.editor.property('Width sizing')).waitForValue('hug');
  await (await harness.editor.property('Height sizing')).waitForValue('hug');
  await waitForUniformPadding(harness, '10');
  expect(
    await (await harness.editor.node('AL Scope B Child')).localSize(),
  ).toEqual({ width: 40, height: 40 });
  await harness.input.keyboard.press('Meta+z');
  await harness.editor.selectLayerPath(['AL Scope A', 'AL Scope A Child 1']);
  await harness.editor.selectLayerPath(['AL Scope A', 'AL Scope A Child 2']);
  await harness.editor.selectLayerPath(['AL Scope B', 'AL Scope B Child']);
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Gap',
  );
  await harness.input.keyboard.press('Meta+Shift+z');
  await harness.editor.selectLayerPath([
    'AL Scope A',
    wrapper,
    'AL Scope A Child 1',
  ]);
  await harness.editor.selectLayerPath(['AL Scope B', 'AL Scope B Child']);
  await (await harness.editor.property('Gap')).waitForValue('10');
  for (const parent of ['AL Scope A', 'AL Scope B']) {
    await harness.editor.selectLayerPath([parent]);
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Gap',
    );
  }
}

/** CRY-276: structural wrapping is allowed without editing instance internals. */
export async function checkConcreteInstanceWrapper(
  harness: Harness,
): Promise<void> {
  await harness.editor.selectLayerPath([
    'AL Ordinary Parent',
    'AL Instance Child',
  ]);
  const before = await (
    await harness.editor.node('AL Instance Child')
  ).localSize();
  await harness.input.keyboard.press('Shift+a');
  const selected = await harness.editor.selectedNames();
  expect(selected).toHaveLength(1);
  expect(selected[0]).not.toBe('AL Instance Child');
  const wrapper = selected[0];
  if (!wrapper) throw new Error('Missing concrete instance wrapper');
  await expectNewWrapper(harness, ['hug', 'hug']);
  await (await harness.editor.property('Gap')).waitForValue('10');
  await harness.editor.selectLayerPath([
    'AL Ordinary Parent',
    wrapper,
    'AL Instance Child',
  ]);
  expect(
    await (await harness.editor.node('AL Instance Child')).localSize(),
  ).toEqual(before);
  expect(
    await (await harness.editor.property('Instance options')).enabled(),
  ).toBe(true);
  await (await harness.editor.property('Show label')).waitForValue('true');
  await harness.input.keyboard.press('Meta+z');
  await harness.editor.selectLayerPath([
    'AL Ordinary Parent',
    'AL Instance Child',
  ]);
  expect(
    await (await harness.editor.node('AL Instance Child')).localSize(),
  ).toEqual(before);
}
