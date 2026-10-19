import { expect } from '@wdio/globals';

import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';

import {
  AUTO_LAYOUT_FLOWS,
  type AutoLayoutFlow,
} from '../../../conformance/autoLayoutConformance.ts';
import {
  accessibleElementBounds,
  readElementEnabled,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import {
  expectRetainedGap,
  setSpacing,
  setUniformPadding,
  waitForSizingChoices,
  waitForSpacing,
  waitForUniformPadding,
} from '../../../harness/editor/autoLayoutPanel.ts';
import {
  beginResize,
  cancelSpacingKnobDrag,
  dragFromPoint,
  dragSpacingKnob,
  editSpacingInline,
  gapPoint,
  hoverPoint,
  markCanvas,
  nodeCentre,
  pointBelow,
  waitForCanvasChange,
  waitForCanvasRestored,
  waitForNodeBounds,
  waitForNoSpacingKnob,
} from '../../../harness/editor/autoLayoutCanvas.ts';
import { showAdvancedTextOptions } from '../../../harness/editor/text.ts';
import { createHarness, type Harness } from '../../../harness/index.ts';
import { observedValue, waitUntilValue } from '../../../harness/core/wait.ts';
import {
  TOKENS_FIXTURE,
  TOKENS_LIBRARY_SETS,
  activateTokenThemes,
  applyToken,
  applyTokenFromMenu,
  authorToken,
  authorTokenTheme,
  closeTokensPanel,
  createTokenSet,
  libraryTokenOfType,
  openTokenForm,
  openTokensPanel,
  prepareTokensLibrary,
  saveTokenForm,
  selectNode,
  unbindToken,
  UNBOUND,
  waitForTokenBinding,
} from '../tokens/_tokensTestKit.ts';
import { addToComponentThroughInspector } from '../components/instance-property-overrides/_instancePropertyOverridesTestKit.ts';
import {
  checkCreationContract,
  checkScopedCreationContract,
  checkConcreteInstanceWrapper,
} from './_autoLayoutCreationContract.ts';

const flow = (id: AutoLayoutFlow['id']): AutoLayoutFlow => {
  const found = AUTO_LAYOUT_FLOWS.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Missing Auto Layout flow ${id}`);
  return found;
};

const title = (id: AutoLayoutFlow['id']): string => {
  const entry = flow(id);
  return `${entry.id} — ${entry.title} [${entry.coverage.join(', ')}]`;
};

async function prepare(): Promise<Harness> {
  const harness = createHarness();
  await harness.app.prepareScenario('auto-layout-conformance');
  await harness.editor.setPanels('open');
  return harness;
}

async function reloadAt100Percent(harness: Harness): Promise<void> {
  await harness.app.session.reloadCurrentSession();
  await harness.input.keyboard.press('Meta+0');
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Open view options, 100%',
  );
}

async function exactBounds(harness: Harness, name: string) {
  return (await harness.editor.node(name)).bounds();
}

async function relativeXs(
  harness: Harness,
  names: readonly string[],
  originX: number,
): Promise<number[]> {
  const xs: number[] = [];
  for (const name of names) {
    xs.push((await exactBounds(harness, name)).x - originX);
  }
  return xs;
}

async function nodeYs(
  harness: Harness,
  names: readonly string[],
): Promise<number[]> {
  const ys: number[] = [];
  for (const name of names) {
    ys.push((await exactBounds(harness, name)).y);
  }
  return ys;
}

async function waitForExactBounds(
  harness: Harness,
  name: string,
  expected: Awaited<ReturnType<typeof exactBounds>>,
) {
  return waitUntilValue(
    async () => observedValue(await exactBounds(harness, name)),
    (current) =>
      current.x === expected.x &&
      current.y === expected.y &&
      current.width === expected.width &&
      current.height === expected.height,
    { description: `${JSON.stringify(name)} to preserve its exact bounds` },
  );
}

async function scrollInspector(
  harness: Harness,
  deltaY: number,
): Promise<void> {
  const panel = await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Inspector',
  );
  await harness.input.wheel(
    await accessibleElementBounds(
      harness.target,
      harness.automationProfile,
      panel,
    ),
    { deltaY },
  );
}

async function chooseTextResizeOption(
  control: Awaited<ReturnType<Harness['editor']['property']>>,
  optionName: 'Auto height' | 'Fixed size',
): Promise<void> {
  await control.chooseOption(optionName);
}

async function selectPath(
  harness: Harness,
  path: readonly [string, ...string[]],
) {
  await harness.editor.selectLayerPath(path);
}

function expectDifferentPixel(
  actual: CanvasPixel,
  other: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, other) < 6) {
    throw new Error(
      `${because}: both rendered ${formatPixel(actual)} and ${formatPixel(other)}`,
    );
  }
}

/**
 * Gives every normative product row an executable, grep-stable address. The
 * callback must contain the public observation that proves this one row; the
 * static release audit rejects IDs that appear only in a flow title/comment.
 */
async function evidence(
  id: string,
  observe: () => void | Promise<void>,
): Promise<void> {
  if (id.length === 0) throw new Error('Conformance evidence id is required');
  await observe();
}

async function applySpacingTokenToAllPaddings(
  harness: Harness,
  path: string,
): Promise<void> {
  for (const edge of ['Top', 'Right', 'Bottom', 'Left'] as const) {
    await applyTokenFromMenu(harness, path, [`Padding ${edge}`]);
  }
}

describe('Auto Layout current-contract product conformance', () => {
  it(title('F1'), async () => {
    const harness = await prepare();

    await selectPath(harness, ['AL Plain Frame']);
    const frameBefore = await exactBounds(harness, 'AL Plain Frame');
    expect(frameBefore).toMatchObject({ width: 150, height: 100 });
    await harness.input.keyboard.press('Shift+a');
    expect(
      await (await harness.editor.property('Horizontal layout')).enabled(),
    ).toBe(true);
    await (await harness.editor.property('Gap')).waitForValue('10');
    await waitForUniformPadding(harness, '10');
    await (await harness.editor.property('Clip content')).waitForValue('true');
    expect(await harness.editor.appearance('fill').count()).toBe(1);
    await (
      await harness.editor.appearance('fill').item(1).control('color')
    ).waitForValue('#ffffff');
    await (await harness.editor.property('Width sizing')).waitForValue('hug');
    await (await harness.editor.property('Height sizing')).waitForValue('hug');
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
    await evidence('FIG-OBS-027', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
      await (await harness.editor.property('Gap')).waitForValue('10');
      await (
        await harness.editor.property('Clip content')
      ).waitForValue('true');
    });
    await evidence('AL-E2E-CREATE-001', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
      await (await harness.editor.property('Width sizing')).waitForValue('hug');
    });
    await evidence('AL-E2E-CREATE-008', async () => {
      await waitForUniformPadding(harness, '10');
      await (
        await harness.editor.appearance('fill').item(1).control('color')
      ).waitForValue('#ffffff');
    });
    await evidence('AL-PROBE-090', async () => {
      expect(frameBefore).toMatchObject({ width: 150, height: 100 });
      expect(await harness.editor.appearance('fill').count()).toBe(1);
    });
    await harness.input.keyboard.press('Meta+z');
    await harness.input.keyboard.press('Meta+Shift+z');

    await (await harness.editor.property('Gap')).setNumber(23);
    await (await harness.editor.property('Gap')).waitForValue('23');
    await harness.input.keyboard.press('Alt+Shift+a');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Gap',
    );
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
    await harness.input.keyboard.press('Shift+a');
    await (await harness.editor.property('Gap')).waitForValue('10');
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
    await evidence('FIG-OBS-055', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
      await (await harness.editor.property('Gap')).waitForValue('10');
    });
    await evidence('AL-E2E-CREATE-004', async () => {
      await (await harness.editor.property('Gap')).waitForValue('10');
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(frameBefore);
    });
    await evidence('AL-PROBE-049', async () => {
      expect(
        await (await harness.editor.property('Horizontal layout')).enabled(),
      ).toBe(true);
    });

    await harness.editor.selectTool('rectangle');
    await harness.editor.dragCanvas(
      { x: frameBefore.x + 10, y: frameBefore.y + 10 },
      { x: frameBefore.x + 60, y: frameBefore.y + 40 },
    );
    await harness.editor.renameSelectedLayer('AL First Flow Child');
    const firstResolved = await waitForNodeBounds(harness, 'AL Plain Frame', {
      width: 70,
      height: 50,
    });
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Hide layer AL First Flow Child',
      ),
    );
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(firstResolved);
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Show layer AL First Flow Child',
      ),
    );
    // Restored flow must resume Hug, not merely reuse the same cached size.
    await (await harness.editor.property('Width')).setNumber(80);
    expect(
      await (await harness.editor.node('AL Plain Frame')).localSize(),
    ).toEqual({ width: 100, height: 50 });
    await (await harness.editor.property('Width')).setNumber(50);
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(firstResolved);
    await (await harness.editor.property('Toggle absolute position')).click();
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(firstResolved);
    await (await harness.editor.property('Toggle absolute position')).click();
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(firstResolved);
    await evidence('FIG-OBS-028', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(
        firstResolved,
      );
      expect(await exactBounds(harness, 'AL First Flow Child')).toMatchObject({
        x: firstResolved.x + 10,
        y: firstResolved.y + 10,
      });
    });
    await selectPath(harness, ['AL Plain Frame', 'AL First Flow Child']);
    await harness.input.keyboard.press('Backspace');
    expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(firstResolved);
    await evidence('AL-E2E-SIZE-013', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(
        firstResolved,
      );
    });
    await harness.input.keyboard.press('Meta+z');
    await evidence('AL-E2E-SIZE-014', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(
        firstResolved,
      );
      expect(await exactBounds(harness, 'AL First Flow Child')).toMatchObject({
        width: 50,
        height: 30,
      });
    });
    await evidence('AL-PROBE-027', async () => {
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(
        firstResolved,
      );
      expect(await exactBounds(harness, 'AL First Flow Child')).toMatchObject({
        width: 50,
        height: 30,
      });
    });

    const looseOne = await exactBounds(harness, 'AL Loose One');
    await (await harness.editor.node('AL Loose One')).click();
    await harness.input.keyboard.press('Shift+a');
    await harness.editor.renameSelectedLayer('AL Wrapped One');
    await (await harness.editor.property('Width sizing')).waitForValue('hug');
    await (await harness.editor.property('Height sizing')).waitForValue('hug');
    await waitForUniformPadding(harness, '0');
    await (await harness.editor.property('Gap')).waitForValue('10');
    await (await harness.editor.property('Clip content')).waitForValue('false');
    expect(await harness.editor.appearance('fill').count()).toBe(0);
    await selectPath(harness, ['AL Wrapped One', 'AL Loose One']);
    expect(await exactBounds(harness, 'AL Loose One')).toEqual(looseOne);
    await evidence('AL-E2E-CREATE-002', async () => {
      expect(await exactBounds(harness, 'AL Loose One')).toEqual(looseOne);
      await harness.editor.waitForSelectedNames(['AL Loose One']);
    });

    const looseTwo = await exactBounds(harness, 'AL Loose Two');
    const looseThree = await exactBounds(harness, 'AL Loose Three');
    await selectPath(harness, ['AL Loose Two']);
    await harness.editor.addLayerPathToSelection(['AL Loose Three']);
    await harness.editor.waitForSelectedNames([
      'AL Loose Two',
      'AL Loose Three',
    ]);
    await harness.input.keyboard.press('Shift+a');
    await harness.editor.renameSelectedLayer('AL Wrapped Multiple');
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    await (await harness.editor.property('Height sizing')).waitForValue('hug');
    await waitForSpacing(harness, 'between');
    await waitForUniformPadding(harness, '0');
    await (await harness.editor.property('Clip content')).waitForValue('false');
    expect(await harness.editor.appearance('fill').count()).toBe(0);
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Wrapped Multiple', 'AL Loose Two'],
        ['AL Wrapped Multiple', 'AL Loose Three'],
      ]),
    ).toEqual(['AL Loose Three', 'AL Loose Two']);
    expect(await exactBounds(harness, 'AL Loose Two')).toEqual(looseTwo);
    expect(await exactBounds(harness, 'AL Loose Three')).toEqual(looseThree);
    expect(looseTwo.x).toBeLessThan(looseThree.x);
    await evidence('AL-E2E-CREATE-003', async () => {
      expect(
        await harness.editor.layerTreeOrder([
          ['AL Wrapped Multiple', 'AL Loose Two'],
          ['AL Wrapped Multiple', 'AL Loose Three'],
        ]),
      ).toEqual(['AL Loose Three', 'AL Loose Two']);
      expect((await exactBounds(harness, 'AL Loose Two')).x).toBeLessThan(
        (await exactBounds(harness, 'AL Loose Three')).x,
      );
    });
    await evidence('AL-PROBE-051', async () => {
      expect(await exactBounds(harness, 'AL Loose Two')).toEqual(looseTwo);
      expect(await exactBounds(harness, 'AL Loose Three')).toEqual(looseThree);
    });

    const horizontalBeforeInsert = await exactBounds(harness, 'AL Horizontal');
    for (const insertion of [
      {
        name: 'Inserted Start',
        from: {
          x: horizontalBeforeInsert.x + 5,
          y: horizontalBeforeInsert.y + 10,
        },
        to: {
          x: horizontalBeforeInsert.x + 25,
          y: horizontalBeforeInsert.y + 30,
        },
      },
      {
        name: 'Inserted Middle',
        from: {
          x: horizontalBeforeInsert.x + 80,
          y: horizontalBeforeInsert.y + 10,
        },
        to: {
          x: horizontalBeforeInsert.x + 100,
          y: horizontalBeforeInsert.y + 30,
        },
      },
      {
        name: 'Inserted End',
        from: {
          x: horizontalBeforeInsert.x + horizontalBeforeInsert.width - 15,
          y: horizontalBeforeInsert.y + 10,
        },
        to: {
          x: horizontalBeforeInsert.x + horizontalBeforeInsert.width - 5,
          y: horizontalBeforeInsert.y + 30,
        },
      },
    ]) {
      await harness.editor.selectTool('rectangle');
      await harness.editor.dragCanvas(insertion.from, insertion.to);
      await harness.editor.renameSelectedLayer(insertion.name);
      await harness.editor.waitForSelectedNames([insertion.name]);
    }

    expect(
      await harness.editor.layerTreeOrder([
        ['AL Horizontal', 'Inserted Start'],
        ['AL Horizontal', 'Inserted Middle'],
        ['AL Horizontal', 'Inserted End'],
      ]),
    ).toEqual(['Inserted End', 'Inserted Middle', 'Inserted Start']);
    const insertedStart = await exactBounds(harness, 'Inserted Start');
    const insertedMiddle = await exactBounds(harness, 'Inserted Middle');
    const insertedEnd = await exactBounds(harness, 'Inserted End');
    expect(insertedStart.x).toBeLessThan(insertedMiddle.x);
    expect(insertedMiddle.x).toBeLessThan(insertedEnd.x);
    await evidence('AL-E2E-CREATE-005', async () => {
      expect(
        await harness.editor.layerTreeOrder([
          ['AL Horizontal', 'Inserted Start'],
          ['AL Horizontal', 'Inserted Middle'],
          ['AL Horizontal', 'Inserted End'],
        ]),
      ).toEqual(['Inserted End', 'Inserted Middle', 'Inserted Start']);
      expect((await exactBounds(harness, 'Inserted Start')).x).toBeLessThan(
        (await exactBounds(harness, 'Inserted Middle')).x,
      );
      expect((await exactBounds(harness, 'Inserted Middle')).x).toBeLessThan(
        (await exactBounds(harness, 'Inserted End')).x,
      );
    });

    for (const name of ['Inserted Start', 'Inserted Middle', 'Inserted End']) {
      await selectPath(harness, ['AL Horizontal', name]);
      await harness.input.keyboard.press('Backspace');
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        name,
      );
      await harness.input.keyboard.press('Meta+z');
      await harness.editor.node(name);
      await harness.input.keyboard.press('Meta+Shift+z');
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        name,
      );
      await harness.input.keyboard.press('Meta+z');
      await harness.editor.node(name);
    }

    await selectPath(harness, ['AL Horizontal', 'Inserted Middle']);
    const insertionSelection = await harness.editor.selectionSnapshot();
    await harness.input.keyboard.press('Meta+d');
    await harness.editor.waitForSelectionChange(insertionSelection);
    await harness.editor.renameSelectedLayer('Inserted Middle Copy');
    await harness.input.keyboard.press('Backspace');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Inserted Middle Copy',
    );
    await harness.input.keyboard.press('Meta+z');
    await harness.editor.node('Inserted Middle Copy');
    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Inserted Middle Copy',
    );

    await selectPath(harness, ['AL Wrapped', 'AL W C']);
    const wrappedBounds = await exactBounds(harness, 'AL Wrapped');
    await harness.editor.selectTool('text');
    await harness.editor.clickCanvas({
      x: wrappedBounds.x + 15,
      y: wrappedBounds.y + 15,
    });
    await harness.editor.text.waitForActive();
    await harness.editor.text.type('wrapped insertion');
    await harness.editor.text.waitForContent('wrapped insertion');
    await harness.input.keyboard.press('Escape');
    await harness.editor.text.waitForInactive();
    await harness.editor.renameSelectedLayer('Inserted Wrapped Text');
    await harness.editor.waitForSelectedNames(['Inserted Wrapped Text']);
    await checkCreationContract(harness);
    await reloadAt100Percent(harness);
    await selectPath(harness, ['AL Plain Frame']);
    // A hugging axis shows `Hug` in place of its number while idle.
    await (await harness.editor.property('Width')).waitForValue('Hug');
    await (await harness.editor.property('Height')).waitForValue('Hug');
    // Hug is measured from text metrics, so it may carry float32 noise.
    const huggedPlain = await exactBounds(harness, 'AL Plain Frame');
    expect(huggedPlain.width).toBeCloseTo(70, 3);
    expect(huggedPlain.height).toBeCloseTo(50, 3);
    await harness.editor.node('Inserted Wrapped Text');
  });

  it(title('F2'), async () => {
    const harness = await prepare();
    const originalNestedA = await exactBounds(harness, 'AL Nested A');
    const originalNestedB = await exactBounds(harness, 'AL Nested B');
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner']);
    let nestedSelection = await harness.editor.selectionSnapshot();
    await harness.input.keyboard.press('Meta+c');
    await harness.input.keyboard.press('Meta+v');
    await harness.editor.waitForSelectionChange(nestedSelection);
    await harness.editor.renameSelectedLayer('AL Nested Inner Copy');
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner Copy',
      'AL Nested A 1',
    ]);
    await harness.editor.renameSelectedLayer('AL Nested Copy A');
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner Copy',
      'AL Nested B 1',
    ]);
    await harness.editor.renameSelectedLayer('AL Nested Copy B');
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner Copy']);
    await (await harness.editor.property('Gap')).setNumber(33);
    await (await harness.editor.property('Gap')).waitForValue('33');
    expect(await exactBounds(harness, 'AL Nested A')).toEqual(originalNestedA);
    expect(await exactBounds(harness, 'AL Nested B')).toEqual(originalNestedB);
    const copiedA = await exactBounds(harness, 'AL Nested Copy A');
    const copiedB = await exactBounds(harness, 'AL Nested Copy B');
    expect(copiedB.x - copiedA.x).toBe(copiedA.width + 33);
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner']);
    await (await harness.editor.property('Gap')).waitForValue('10');
    await evidence('AL-E2E-CREATE-007', async () => {
      await (await harness.editor.property('Gap')).waitForValue('10');
      expect(copiedB.x - copiedA.x).toBe(copiedA.width + 33);
      expect(await exactBounds(harness, 'AL Nested A')).toEqual(
        originalNestedA,
      );
    });

    await selectPath(harness, ['AL Horizontal', 'AL H B']);

    let selection = await harness.editor.selectionSnapshot();
    await harness.input.keyboard.press('Meta+d');
    await harness.editor.waitForSelectionChange(selection);
    await harness.input.keyboard.press('Meta+z');
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await harness.input.keyboard.press('Meta+Shift+z');
    await harness.input.keyboard.press('Meta+z');

    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    selection = await harness.editor.selectionSnapshot();
    await harness.input.keyboard.press('Meta+c');
    await harness.input.keyboard.press('Meta+v');
    await harness.editor.waitForSelectionChange(selection);
    await harness.editor.renameSelectedLayer('AL H B Clipboard Copy');
    await harness.input.keyboard.press('Backspace');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'AL H B Clipboard Copy',
    );
    await harness.input.keyboard.press('Meta+z');
    await harness.editor.node('AL H B Clipboard Copy');
    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'AL H B Clipboard Copy',
    );

    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await harness.input.keyboard.press('Meta+x');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'AL H C',
    );
    await harness.input.keyboard.press('Meta+v');
    await harness.editor.waitForSelectedNames(['AL H C']);

    const crossAxisChild = await exactBounds(harness, 'AL H C');
    await harness.editor.dragLayerPath(
      ['AL Horizontal', 'AL H C'],
      ['AL Vertical'],
      'inside',
    );
    await selectPath(harness, ['AL Vertical', 'AL H C']);
    expect(await exactBounds(harness, 'AL H C')).toMatchObject({
      width: crossAxisChild.width,
      height: crossAxisChild.height,
    });
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Vertical', 'AL V A'],
        ['AL Vertical', 'AL V B'],
        ['AL Vertical', 'AL V C'],
        ['AL Vertical', 'AL H C'],
      ]),
    ).toEqual(['AL H C', 'AL V C', 'AL V B', 'AL V A']);
    const verticalA = await exactBounds(harness, 'AL V A');
    const verticalB = await exactBounds(harness, 'AL V B');
    const verticalC = await exactBounds(harness, 'AL V C');
    const verticalMoved = await exactBounds(harness, 'AL H C');
    expect(verticalA.y).toBeLessThan(verticalB.y);
    expect(verticalB.y).toBeLessThan(verticalC.y);
    expect(verticalC.y).toBeLessThan(verticalMoved.y);
    await evidence('AL-E2E-CREATE-006', async () => {
      expect(
        await harness.editor.layerTreeOrder([
          ['AL Vertical', 'AL V C'],
          ['AL Vertical', 'AL H C'],
        ]),
      ).toEqual(['AL H C', 'AL V C']);
      expect(await exactBounds(harness, 'AL H C')).toMatchObject({
        width: crossAxisChild.width,
        height: crossAxisChild.height,
      });
      expect((await exactBounds(harness, 'AL V C')).y).toBeLessThan(
        (await exactBounds(harness, 'AL H C')).y,
      );
    });
    await evidence('AL-E2E-CREATE-009', async () => {
      expect(await exactBounds(harness, 'AL H C')).toMatchObject({
        width: crossAxisChild.width,
        height: crossAxisChild.height,
      });
    });
    await harness.input.keyboard.press('Meta+z');
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    expect(await exactBounds(harness, 'AL H C')).toEqual(crossAxisChild);
    await harness.input.keyboard.press('Meta+Shift+z');
    await selectPath(harness, ['AL Vertical', 'AL H C']);
    await harness.input.keyboard.press('Meta+z');
    await selectPath(harness, ['AL Horizontal', 'AL H C']);

    await harness.editor.dragLayerPath(
      ['AL Horizontal', 'AL H C'],
      ['AL Horizontal', 'AL H A'],
      // The Layers panel is reverse structural order. Dropping below A puts C
      // at structural index 0, which is the topmost index under first-on-top.
      'after',
    );
    const order = await harness.editor.layerTreeOrder([
      ['AL Horizontal', 'AL H C'],
      ['AL Horizontal', 'AL H A'],
      ['AL Horizontal', 'AL H B'],
    ]);
    expect(order).toEqual(['AL H B', 'AL H A', 'AL H C']);
    const reorderedC = await exactBounds(harness, 'AL H C');
    const reorderedA = await exactBounds(harness, 'AL H A');
    expect(reorderedC.x).toBeLessThan(reorderedA.x);
    await evidence('AL-PROBE-050', async () => {
      expect(order).toEqual(['AL H B', 'AL H A', 'AL H C']);
      expect(reorderedC.x).toBeLessThan(reorderedA.x);
      await harness.editor.waitForSelectedNames(['AL H C']);
    });
    await evidence('AL-PROBE-098', async () => {
      expect(await exactBounds(harness, 'AL H C')).toMatchObject({
        width: crossAxisChild.width,
        height: crossAxisChild.height,
      });
    });
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Gap')).setNumber(17);
    const persistedHorizontalOrder = await harness.editor.layerTreeOrder([
      ['AL Horizontal', 'AL H C'],
      ['AL Horizontal', 'AL H A'],
    ]);
    const persistedNestedOrder = await harness.editor.layerTreeOrder([
      ['AL Nested Outer', 'AL Nested Inner Copy', 'AL Nested Copy A'],
      ['AL Nested Outer', 'AL Nested Inner Copy', 'AL Nested Copy B'],
    ]);
    await reloadAt100Percent(harness);
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Gap')).waitForValue('17');
    await (await harness.editor.property('Width')).waitForValue('300');
    await (await harness.editor.property('Height')).waitForValue('80');
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Horizontal', 'AL H C'],
        ['AL Horizontal', 'AL H A'],
      ]),
    ).toEqual(persistedHorizontalOrder);
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner Copy',
      'AL Nested Copy A',
    ]);
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner Copy']);
    await (await harness.editor.property('Gap')).waitForValue('33');
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Nested Outer', 'AL Nested Inner Copy', 'AL Nested Copy A'],
        ['AL Nested Outer', 'AL Nested Inner Copy', 'AL Nested Copy B'],
      ]),
    ).toEqual(persistedNestedOrder);
    await evidence('FIG-OBS-068', async () => {
      await (await harness.editor.property('Gap')).waitForValue('33');
      expect(
        await harness.editor.layerTreeOrder([
          ['AL Nested Outer', 'AL Nested Inner Copy', 'AL Nested Copy A'],
          ['AL Nested Outer', 'AL Nested Inner Copy', 'AL Nested Copy B'],
        ]),
      ).toEqual(persistedNestedOrder);
    });
    await evidence('AL-E2E-PERSIST-001', async () => {
      await selectPath(harness, ['AL Horizontal']);
      await (await harness.editor.property('Width')).waitForValue('300');
      await (await harness.editor.property('Height')).waitForValue('80');
      await (await harness.editor.property('Gap')).waitForValue('17');
      await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner Copy']);
      await (await harness.editor.property('Gap')).waitForValue('33');
    });
    await evidence('AL-E2E-PERSIST-002', async () => {
      expect(
        await harness.editor.layerTreeOrder([
          ['AL Horizontal', 'AL H C'],
          ['AL Horizontal', 'AL H A'],
        ]),
      ).toEqual(persistedHorizontalOrder);
    });
  });

  it(title('F3'), async () => {
    const harness = await prepare();
    await selectPath(harness, ['AL Horizontal']);
    const horizontal = await exactBounds(harness, 'AL Horizontal');

    await (await harness.editor.property('Width')).setNumber(120);
    await (await harness.editor.property('Gap')).setNumber(-25);
    await (await harness.editor.property('Gap')).waitForValue('-25');
    const overlappingA = await exactBounds(harness, 'AL H A');
    const overlappingB = await exactBounds(harness, 'AL H B');
    expect(overlappingB.x - overlappingA.x).toBe(overlappingA.width - 25);
    for (const [alignment, expectedX] of [
      ['Top Left alignment', 10],
      ['Top Center alignment', -5],
      ['Top Right alignment', -20],
    ] as const) {
      await (await harness.editor.property(alignment)).click();
      expect((await exactBounds(harness, 'AL H A')).x - horizontal.x).toBe(
        expectedX,
      );
    }
    await evidence('FIG-OBS-006', async () => {
      expect(
        (await exactBounds(harness, 'AL H B')).x -
          (await exactBounds(harness, 'AL H A')).x,
      ).toBe(35);
      await (await harness.editor.property('Gap')).waitForValue('-25');
    });
    await evidence('AL-E2E-AXIS-008', async () => {
      expect((await exactBounds(harness, 'AL H A')).x - horizontal.x).toBe(-20);
    });
    await evidence('AL-E2E-AXIS-009', async () => {
      expect((await exactBounds(harness, 'AL H A')).x).toBeLessThan(
        horizontal.x,
      );
    });

    await (await harness.editor.property('Width')).setNumber(300);
    await (await harness.editor.property('Gap')).setNumber(20);
    for (const [alignment, expectedX] of [
      ['Top Left alignment', 10],
      ['Top Center alignment', 40],
      ['Top Right alignment', 70],
    ] as const) {
      await (await harness.editor.property(alignment)).click();
      expect((await exactBounds(harness, 'AL H A')).x - horizontal.x).toBe(
        expectedX,
      );
    }
    await evidence('AL-E2E-AXIS-001', async () => {
      expect((await exactBounds(harness, 'AL H A')).x - horizontal.x).toBe(70);
    });

    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Height')).setNumber(40);
    await selectPath(harness, ['AL Horizontal']);
    for (const [alignment, expectedY] of [
      ['Top Left alignment', 10],
      ['Center Left alignment', 20],
      ['Bottom Left alignment', 30],
    ] as const) {
      await (await harness.editor.property(alignment)).click();
      expect((await exactBounds(harness, 'AL H A')).y - horizontal.y).toBe(
        expectedY,
      );
    }
    await evidence('FIG-OBS-036', async () => {
      expect((await exactBounds(harness, 'AL H A')).y - horizontal.y).toBe(30);
    });
    await evidence('AL-E2E-AXIS-004', async () => {
      expect((await exactBounds(harness, 'AL H A')).y - horizontal.y).toBe(30);
    });

    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Toggle size limits')).click();
    await (await harness.editor.property('Min width')).setNumber(40);
    await (await harness.editor.property('Max width')).setNumber(70);
    await (await harness.editor.property('Min height')).setNumber(20);
    await (await harness.editor.property('Max height')).setNumber(50);
    const physicalBeforeDirection = await exactBounds(harness, 'AL H A');
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Vertical layout')).click();
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await evidence('AL-E2E-AXIS-003', async () => {
      expect(await exactBounds(harness, 'AL H A')).toMatchObject({
        width: physicalBeforeDirection.width,
        height: physicalBeforeDirection.height,
      });
      await (await harness.editor.property('Min width')).waitForValue('40');
      await (await harness.editor.property('Max height')).waitForValue('50');
    });
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Horizontal layout')).click();

    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Width')).setNumber(320);
    await (await harness.editor.property('Top Left alignment')).click();
    await (await harness.editor.property('Gap')).setNumber(12);
    for (const [spacing, expectedXs] of [
      ['between', [10, 130, 250]],
      ['around', [30, 130, 230]],
      ['evenly', [40, 130, 220]],
    ] as const) {
      await setSpacing(harness, spacing);
      const actual = await relativeXs(
        harness,
        ['AL H A', 'AL H B', 'AL H C'],
        horizontal.x,
      );
      expect(actual).toEqual(expectedXs);
    }
    await evidence('FIG-OBS-045', async () => {
      const actual = await relativeXs(
        harness,
        ['AL H A', 'AL H B', 'AL H C'],
        horizontal.x,
      );
      expect(actual).toEqual([40, 130, 220]);
    });
    await evidence('AL-E2E-AXIS-006', async () => {
      await waitForSpacing(harness, 'evenly');
      expect((await exactBounds(harness, 'AL H B')).x - horizontal.x).toBe(130);
    });
    await setSpacing(harness, 'fixed', 12);
    await (await harness.editor.property('Gap')).waitForValue('12');

    await (await harness.editor.property('Width')).setNumber(150);
    for (const spacing of ['between', 'around', 'evenly'] as const) {
      await setSpacing(harness, spacing);
      const actual = await relativeXs(
        harness,
        ['AL H A', 'AL H B', 'AL H C'],
        horizontal.x,
      );
      expect(actual).toEqual([10, 70, 130]);
    }
    await evidence('FIG-OBS-005', async () => {
      expect((await exactBounds(harness, 'AL H A')).x - horizontal.x).toBe(10);
      expect((await exactBounds(harness, 'AL H B')).x - horizontal.x).toBe(70);
    });
    await evidence('FIG-OBS-031', async () => {
      expect((await exactBounds(harness, 'AL H A')).x - horizontal.x).toBe(10);
    });
    await evidence('AL-E2E-AXIS-007', async () => {
      expect(
        (await exactBounds(harness, 'AL H B')).x -
          (await exactBounds(harness, 'AL H A')).x,
      ).toBe(60);
    });

    await selectPath(harness, ['AL Vertical']);
    const vertical = await exactBounds(harness, 'AL Vertical');
    for (const [alignment, expectedY] of [
      ['Top Left alignment', 10],
      ['Center Left alignment', 20],
      ['Bottom Left alignment', 30],
    ] as const) {
      await (await harness.editor.property(alignment)).click();
      expect((await exactBounds(harness, 'AL V A')).y - vertical.y).toBe(
        expectedY,
      );
    }
    await evidence('AL-E2E-AXIS-002', async () => {
      expect((await exactBounds(harness, 'AL V A')).y - vertical.y).toBe(30);
    });

    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Height')).setNumber(250);
    await selectPath(harness, ['AL Vertical', 'AL V A']);
    await (await harness.editor.property('Height')).setNumber(40);
    await selectPath(harness, ['AL Vertical', 'AL V B']);
    await (await harness.editor.property('Height')).setNumber(80);
    await selectPath(harness, ['AL Vertical', 'AL V C']);
    await harness.input.keyboard.press('Backspace');
    await selectPath(harness, ['AL Vertical']);
    await setSpacing(harness, 'around');
    expect(
      Math.round(
        ((await exactBounds(harness, 'AL V A')).y - vertical.y) * 100,
      ) / 100,
    ).toBe(37.5);
    expect(
      Math.round(
        ((await exactBounds(harness, 'AL V B')).y - vertical.y) * 100,
      ) / 100,
    ).toBe(132.5);
    await evidence('FIG-OBS-029', async () => {
      expect(
        Math.round(
          ((await exactBounds(harness, 'AL V A')).y - vertical.y) * 100,
        ) / 100,
      ).toBe(37.5);
    });
    await setSpacing(harness, 'evenly');
    expect(
      Math.round(
        ((await exactBounds(harness, 'AL V A')).y - vertical.y) * 100,
      ) / 100,
    ).toBe(46.67);
    expect(
      Math.round(
        ((await exactBounds(harness, 'AL V B')).y - vertical.y) * 100,
      ) / 100,
    ).toBe(123.33);
    await evidence('FIG-OBS-030', async () => {
      expect(
        Math.round(
          ((await exactBounds(harness, 'AL V B')).y - vertical.y) * 100,
        ) / 100,
      ).toBe(123.33);
    });

    await (await harness.editor.property('Height')).setNumber(100);
    for (const spacing of ['between', 'around', 'evenly'] as const) {
      await setSpacing(harness, spacing);
      expect((await exactBounds(harness, 'AL V A')).y - vertical.y).toBe(10);
      expect((await exactBounds(harness, 'AL V B')).y - vertical.y).toBe(50);
    }
    await setSpacing(harness, 'fixed', 10);
    await (await harness.editor.property('Gap')).setNumber(10);
    for (const [alignment, expectedY] of [
      ['Top Left alignment', 10],
      ['Center Left alignment', -15],
      ['Bottom Left alignment', -40],
    ] as const) {
      await (await harness.editor.property(alignment)).click();
      expect((await exactBounds(harness, 'AL V A')).y - vertical.y).toBe(
        expectedY,
      );
    }
    await evidence('FIG-OBS-035', async () => {
      expect((await exactBounds(harness, 'AL V A')).y - vertical.y).toBe(-40);
    });

    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Gap')).setNumber(20);
    // An unset row gap follows, and displays, the column gap.
    await (await harness.editor.property('Row gap')).waitForValue('20');
    expect(
      (await exactBounds(harness, 'AL W C')).y -
        (await exactBounds(harness, 'AL W A')).y,
    ).toBe(80);
    await (await harness.editor.property('Row gap')).setNumber(14);
    await (await harness.editor.property('Gap')).setNumber(30);
    expect(
      (await exactBounds(harness, 'AL W C')).y -
        (await exactBounds(harness, 'AL W A')).y,
    ).toBe(148);
    await (await harness.editor.property('Gap')).setNumber(18);
    const wrappedC = await exactBounds(harness, 'AL W C');
    const wrappedA = await exactBounds(harness, 'AL W A');
    expect(wrappedC.y - wrappedA.y).toBe(74);
    await evidence('FIG-OBS-061', async () => {
      await (await harness.editor.property('Gap')).waitForValue('18');
      await (await harness.editor.property('Row gap')).waitForValue('14');
    });
    await evidence('FIG-OBS-014', async () => {
      expect(wrappedC.y - wrappedA.y).toBe(74);
    });
    await evidence('AL-E2E-WRAP-003', async () => {
      expect(wrappedC.y - wrappedA.y).toBe(74);
    });
    await harness.input.keyboard.press('Meta+z');
    expect(
      (await exactBounds(harness, 'AL W C')).y -
        (await exactBounds(harness, 'AL W A')).y,
    ).toBe(148);
    await harness.input.keyboard.press('Meta+Shift+z');
    await reloadAt100Percent(harness);
    const reloadedWrapped = await exactBounds(harness, 'AL Wrapped');
    const reloadedWrappedScale = reloadedWrapped.width / 160;
    expect(
      (await exactBounds(harness, 'AL W C')).y -
        (await exactBounds(harness, 'AL W A')).y,
    ).toBe(74 * reloadedWrappedScale);

    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Gap')).setNumber(10);
    await (await harness.editor.property('Row gap')).setNumber(20);
    await (await harness.editor.property('Vertical layout')).click();
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Wrap',
    );
    await (await harness.editor.property('Gap')).waitForValue('20');
    await (await harness.editor.property('Horizontal layout')).click();
    await (await harness.editor.property('Wrap')).waitForValue('false');
    await evidence('FIG-OBS-025', async () => {
      await (await harness.editor.property('Wrap')).waitForValue('false');
    });
    await evidence('FIG-OBS-026', async () => {
      await (await harness.editor.property('Gap')).waitForValue('20');
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Row gap',
      );
    });
    await evidence('AL-PROBE-035', async () => {
      await (await harness.editor.property('Horizontal layout')).enabled();
      await (await harness.editor.property('Wrap')).waitForValue('false');
    });

    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Width')).setNumber(320);
    await setSpacing(harness, 'between');
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    await evidence('FIG-OBS-044', async () => {
      await waitForSpacing(harness, 'between');
      await expectRetainedGap(harness, 'between', 12);
    });
    await evidence('AL-PROBE-086', async () => {
      await waitForSpacing(harness, 'between');
      await expectRetainedGap(harness, 'between', 12);
    });
    await (await harness.editor.property('Width')).setNumber(320);
    await setSpacing(harness, 'between');
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await harness.input.keyboard.press('Backspace');
    await evidence('AL-PROBE-028', async () => {
      await selectPath(harness, ['AL Horizontal']);
      await setSpacing(harness, 'around');
      const aroundA = await exactBounds(harness, 'AL H A');
      const aroundC = await exactBounds(harness, 'AL H C');
      expect(aroundC.x - aroundA.x).toBe(150);
      expect(aroundC.y).toBe(aroundA.y);
    });
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await harness.input.keyboard.press('Backspace');
    await selectPath(harness, ['AL Horizontal']);
    const singleChildXs: number[] = [];
    for (const spacing of ['between', 'around', 'evenly'] as const) {
      await setSpacing(harness, spacing);
      singleChildXs.push((await exactBounds(harness, 'AL H A')).x);
    }
    expect(singleChildXs[0]).toBeLessThan(singleChildXs[1]!);
    expect(singleChildXs[1]).toBe(singleChildXs[2]);
    await evidence('FIG-OBS-007', async () => {
      expect(singleChildXs[1]).toBe(singleChildXs[2]);
    });
    const emptyFixed = await exactBounds(harness, 'AL Horizontal');
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await harness.input.keyboard.press('Backspace');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(emptyFixed);

    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    await (await harness.editor.property('Gap')).setNumber(12);
    await setSpacing(harness, 'around');
    const emptyAuto = await exactBounds(harness, 'AL Horizontal');
    await reloadAt100Percent(harness);
    await selectPath(harness, ['AL Horizontal']);
    await waitForSpacing(harness, 'around');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(emptyAuto);
    await evidence('FIG-OBS-032', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(emptyAuto);
      await waitForSpacing(harness, 'around');
    });
    await setSpacing(harness, 'fixed', 12);
    await (await harness.editor.property('Gap')).waitForValue('12');
    await evidence('FIG-OBS-033', async () => {
      await (await harness.editor.property('Gap')).waitForValue('12');
      await waitForSpacing(harness, 'fixed');
    });
    await harness.input.keyboard.press('Meta+z');
    await waitForSpacing(harness, 'around');
    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForSpacing(harness, 'fixed');
    await evidence('FIG-OBS-034', async () => {
      await (await harness.editor.property('Gap')).waitForValue('12');
      await waitForSpacing(harness, 'fixed');
    });
    await evidence('AL-E2E-AXIS-011', async () => {
      await (await harness.editor.property('Gap')).waitForValue('12');
      await waitForSpacing(harness, 'fixed');
    });
    await evidence('AL-PROBE-079', async () => {
      await (await harness.editor.property('Gap')).waitForValue('12');
    });
    await (await harness.editor.property('Gap')).setNumber(0.009);
    await (await harness.editor.property('Gap')).waitForValue('0.01');
    await (await harness.editor.property('Gap')).setNumber(0.004);
    await (await harness.editor.property('Gap')).waitForValue('0');
    await (await harness.editor.property('Gap')).setNumber(-0.009);
    await (await harness.editor.property('Gap')).waitForValue('-0.01');
    await (await harness.editor.property('Gap')).setValue('NaN');
    await (await harness.editor.property('Gap')).waitForValue('-0.01');
    await (await harness.editor.property('Gap')).setValue('Infinity');
    await (await harness.editor.property('Gap')).waitForValue('-0.01');
    await evidence('FIG-OBS-057', async () => {
      await (await harness.editor.property('Gap')).waitForValue('-0.01');
    });
  });

  it(title('F4'), async () => {
    const harness = await prepare();
    await selectPath(harness, ['AL Horizontal']);
    const fixedWithChildren = await exactBounds(harness, 'AL Horizontal');
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    expect((await exactBounds(harness, 'AL Horizontal')).width).toBeLessThan(
      fixedWithChildren.width,
    );
    await evidence('AL-E2E-SIZE-001', async () => {
      await (await harness.editor.property('Width sizing')).waitForValue('hug');
    });
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(
      fixedWithChildren,
    );
    await selectPath(harness, ['AL Horizontal', 'AL H A']);

    // A rect child offers no Hug, so its height stays Fixed.
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    await (await harness.editor.property('Toggle size limits')).click();
    await (await harness.editor.property('Min width')).setNumber(80);
    await (await harness.editor.property('Max width')).setNumber(110);
    const a = await exactBounds(harness, 'AL H A');
    expect(a.width).toBeGreaterThanOrEqual(80);
    expect(a.width).toBeLessThanOrEqual(110);

    await (await harness.editor.property('Min width')).setNumber(150);
    await (await harness.editor.property('Min width')).waitForValue('150');
    await (await harness.editor.property('Max width')).waitForValue('150');
    await evidence('FIG-OBS-020', async () => {
      await (await harness.editor.property('Min width')).waitForValue('150');
      await (await harness.editor.property('Max width')).waitForValue('150');
    });
    await (await harness.editor.property('Max width')).setNumber(100);
    await (await harness.editor.property('Min width')).waitForValue('100');
    await (await harness.editor.property('Max width')).waitForValue('100');
    await evidence('FIG-OBS-019', async () => {
      await (await harness.editor.property('Min width')).waitForValue('100');
      await (await harness.editor.property('Max width')).waitForValue('100');
    });
    await evidence('AL-E2E-SIZE-010', async () => {
      expect((await exactBounds(harness, 'AL H A')).width).toBe(100);
    });

    // Freeze the first flexible item at its exact clamp. The second flexible
    // item receives all remaining content space; the fixed sibling is stable.
    await (await harness.editor.property('Max width')).setNumber(80);
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 80 });
    expect(await exactBounds(harness, 'AL H B')).toMatchObject({ width: 120 });
    expect(await exactBounds(harness, 'AL H C')).toMatchObject({ width: 60 });
    await evidence('FIG-OBS-040', async () => {
      expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 80 });
      expect(await exactBounds(harness, 'AL H B')).toMatchObject({
        width: 120,
      });
    });
    await evidence('AL-E2E-SIZE-008', async () => {
      expect(await exactBounds(harness, 'AL H C')).toMatchObject({ width: 60 });
    });
    await evidence('AL-PROBE-033', async () => {
      expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 80 });
      expect(await exactBounds(harness, 'AL H B')).toMatchObject({
        width: 120,
      });
    });

    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Max width')).setNumber(150);
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await (await harness.editor.property('Max width')).setNumber(120);
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (await harness.editor.property('Toggle absolute position')).click();
    await (
      await harness.editor.property('Toggle absolute position')
    ).waitForValue('true');
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Width')).setNumber(400);
    for (const [spacing, expected] of [
      ['between', [10, 270]],
      ['around', [37.5, 242.5]],
      ['evenly', [46.67, 233.33]],
    ] as const) {
      await setSpacing(harness, spacing);
      expect(
        Math.round(
          ((await exactBounds(harness, 'AL H A')).x - fixedWithChildren.x) *
            100,
        ) / 100,
      ).toBe(expected[0]);
      expect(
        Math.round(
          ((await exactBounds(harness, 'AL H B')).x - fixedWithChildren.x) *
            100,
        ) / 100,
      ).toBe(expected[1]);
    }
    await evidence('FIG-OBS-041', async () => {
      expect((await exactBounds(harness, 'AL H A')).width).toBeCloseTo(150, 3);
      expect((await exactBounds(harness, 'AL H B')).width).toBeCloseTo(120, 3);
    });
    await evidence('AL-E2E-AXIS-010', async () => {
      expect(
        Math.round(
          ((await exactBounds(harness, 'AL H B')).x - fixedWithChildren.x) *
            100,
        ) / 100,
      ).toBe(233.33);
    });
    await evidence('AL-PROBE-085', async () => {
      expect((await exactBounds(harness, 'AL H A')).width).toBeCloseTo(150, 3);
      expect((await exactBounds(harness, 'AL H B')).width).toBeCloseTo(120, 3);
    });

    await setSpacing(harness, 'fixed', 10);
    await (await harness.editor.property('Gap')).setNumber(10);
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Max width')).setNumber(250);
    await (await harness.editor.property('Min width')).setNumber(250);
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await (await harness.editor.property('Max width')).setNumber(250);
    await (await harness.editor.property('Min width')).setNumber(250);
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 250 });
    expect(await exactBounds(harness, 'AL H B')).toMatchObject({ width: 250 });
    await evidence('AL-E2E-SIZE-009', async () => {
      expect(
        (await exactBounds(harness, 'AL H B')).x -
          (await exactBounds(harness, 'AL H A')).x,
      ).toBe(260);
    });
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Min width')).setNumber(80);
    await (await harness.editor.property('Max width')).setNumber(80);
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await (await harness.editor.property('Min width')).setNumber(0);
    await (await harness.editor.property('Max width')).setNumber(120);
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (await harness.editor.property('Toggle absolute position')).click();
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Width')).setNumber(300);

    // Last edit wins in both conflict directions without changing the current
    // outer geometry. Setting the fixed parent to Hug freezes its Fill child;
    // setting that child back to Fill restores a Fixed parent.
    await selectPath(harness, ['AL Horizontal']);
    const fixedParent = await exactBounds(harness, 'AL Horizontal');
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    await selectPath(harness, ['AL Horizontal']);
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    await evidence('FIG-OBS-008', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
      await selectPath(harness, ['AL Horizontal', 'AL H B']);
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fill');
    });
    await evidence('FIG-OBS-009', async () => {
      await selectPath(harness, ['AL Horizontal']);
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
    });
    await evidence('FIG-OBS-043', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
    });
    await evidence('AL-E2E-SIZE-002', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
    });
    await evidence('AL-E2E-SIZE-003', async () => {
      await selectPath(harness, ['AL Horizontal', 'AL H A']);
      expect((await exactBounds(harness, 'AL H A')).width).toBe(80);
    });

    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await (await harness.editor.property('Max width')).setNumber(300);
    const fillBeforeResize = await exactBounds(harness, 'AL H B');
    await (
      await harness.editor.handle('AL H B — right resize handle')
    ).dragBy({ x: 20, y: 0 });
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    expect((await exactBounds(harness, 'AL H B')).width).toBe(
      fillBeforeResize.width + 20,
    );
    await harness.input.keyboard.press('Meta+z');
    await (await harness.editor.property('Width sizing')).waitForValue('fill');
    await evidence('AL-E2E-SIZE-015', async () => {
      expect(await exactBounds(harness, 'AL H B')).toEqual(fillBeforeResize);
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fill');
    });
    await evidence('AL-PROBE-088', async () => {
      expect(await exactBounds(harness, 'AL H B')).toEqual(fillBeforeResize);
    });

    // An ordinary pointer resize and its undo are one public history step.
    await selectPath(harness, ['AL Horizontal']);
    await (
      await harness.editor.handle('AL Horizontal — right resize handle')
    ).dragBy({ x: 40, y: 0 });
    expect(await exactBounds(harness, 'AL Horizontal')).toMatchObject({
      width: 340,
    });
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);
    await (
      await harness.editor.handle('AL Horizontal — right resize handle')
    ).doubleClick();
    await evidence('AL-E2E-SIZE-016', async () => {
      await (await harness.editor.property('Width sizing')).waitForValue('hug');
    });
    await evidence('AL-PROBE-089', async () => {
      expect(
        (await exactBounds(harness, 'AL Horizontal')).width,
      ).toBeGreaterThan(0);
    });
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(fixedParent);

    await selectPath(harness, ['AL Horizontal']);
    await setUniformPadding(harness, 12);
    await (await harness.editor.property('Per-side padding')).click();
    await (await harness.editor.property('Padding top')).setNumber(7);
    await (await harness.editor.property('Padding right')).setNumber(13);
    await (await harness.editor.property('Padding bottom')).setNumber(17);
    await (await harness.editor.property('Padding left')).setNumber(19);
    await (await harness.editor.property('Width')).setNumber(10);
    const first = await exactBounds(harness, 'AL H A');
    const parent = await exactBounds(harness, 'AL Horizontal');
    expect(parent.width).toBe(32);
    expect(first.x - parent.x).toBe(19);
    expect(first.y - parent.y).toBe(7);
    await (await harness.editor.property('Width')).waitForValue('32');
    await evidence('FIG-OBS-001', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toMatchObject({
        width: 32,
      });
      await (await harness.editor.property('Width')).waitForValue('32');
    });
    await evidence('AL-E2E-SIZE-011', async () => {
      expect(first.x - parent.x).toBe(19);
      expect(first.y - parent.y).toBe(7);
    });
    await evidence('AL-E2E-BOX-001', async () => {
      expect(parent.width).toBe(32);
      expect(first.x - parent.x).toBe(19);
    });

    // The same hard minimum wins over an authored max; there is no latent
    // sub-minimum box left behind for a later layout pass.
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Toggle size limits')).click();
    await (await harness.editor.property('Max width')).setNumber(1);
    await selectPath(harness, ['AL Horizontal']);
    expect((await exactBounds(harness, 'AL Horizontal')).width).toBe(32);
    await evidence('AL-E2E-SIZE-012', async () => {
      expect((await exactBounds(harness, 'AL Horizontal')).width).toBe(32);
    });

    // Inside stroke is the only alignment that contributes physical insets.
    // The exact border-box arithmetic is primary; the edge pixel proves that
    // the authored stroke is also painted rather than merely reserved.
    const boxWithoutStroke = await exactBounds(harness, 'AL Horizontal');
    const edgeWithoutStroke = await harness.editor.canvas.nodePixel(
      'AL Horizontal',
      { at: { x: 0.1, y: 0.5 } },
    );
    const strokes = harness.editor.appearance('stroke');
    await strokes.add();
    await strokes.waitForCount(1);
    await (await strokes.item(1).control('width')).setNumber(6);
    await (await strokes.item(1).control('position')).chooseOption('Inside');
    const firstInsideStrokeBounds = await exactBounds(harness, 'AL Horizontal');
    expect(firstInsideStrokeBounds.width).toBe(boxWithoutStroke.width + 12);
    expect(firstInsideStrokeBounds.height).toBeCloseTo(
      boxWithoutStroke.height,
      3,
    );
    const firstWithInsideStroke = await exactBounds(harness, 'AL H A');
    expect(firstWithInsideStroke.x - firstInsideStrokeBounds.x).toBeCloseTo(
      25,
      3,
    );
    expect(firstWithInsideStroke.y - firstInsideStrokeBounds.y).toBeCloseTo(
      13,
      3,
    );
    const paintedInsideStroke = await harness.editor.canvas.nodePixel(
      'AL Horizontal',
      { at: { x: 0.1, y: 0.5 } },
    );
    expectDifferentPixel(
      paintedInsideStroke,
      edgeWithoutStroke,
      'an included inside stroke must paint at the reserved edge',
    );
    await evidence('FIG-OBS-002', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      expect(bounds.width).toBe(boxWithoutStroke.width + 12);
      expect(bounds.height).toBeCloseTo(boxWithoutStroke.height, 3);
      const child = await exactBounds(harness, 'AL H A');
      expect(child.x - bounds.x).toBeCloseTo(25, 3);
      expect(child.y - bounds.y).toBeCloseTo(13, 3);
      expectDifferentPixel(
        paintedInsideStroke,
        edgeWithoutStroke,
        'included inside stroke evidence',
      );
    });
    await strokes.add();
    await strokes.waitForCount(2);
    await (await strokes.item(2).control('width')).setNumber(6);
    await (await strokes.item(2).control('position')).chooseOption('Inside');
    const duplicateInsideStrokeBounds = await exactBounds(
      harness,
      'AL Horizontal',
    );
    expect(duplicateInsideStrokeBounds.width).toBe(boxWithoutStroke.width + 12);
    expect(duplicateInsideStrokeBounds.height).toBeCloseTo(
      boxWithoutStroke.height,
      3,
    );
    await evidence('AL-PROBE-083', async () => {
      expect(await strokes.count()).toBe(2);
      const bounds = await exactBounds(harness, 'AL Horizontal');
      expect(bounds.width).toBe(boxWithoutStroke.width + 12);
      expect(bounds.height).toBeCloseTo(boxWithoutStroke.height, 3);
    });
    await strokes.item(2).remove();
    await strokes.waitForCount(1);

    await (await strokes.item(1).control('position')).chooseOption('Center');
    const centerStrokeBounds = await exactBounds(harness, 'AL Horizontal');
    expect(centerStrokeBounds.width).toBe(firstInsideStrokeBounds.width);
    expect(centerStrokeBounds.height).toBeCloseTo(
      firstInsideStrokeBounds.height,
      3,
    );
    const firstWithCenterStroke = await exactBounds(harness, 'AL H A');
    expect(firstWithCenterStroke.x - centerStrokeBounds.x).toBeCloseTo(19, 3);
    expect(firstWithCenterStroke.y - centerStrokeBounds.y).toBeCloseTo(7, 3);
    await (await strokes.item(1).control('position')).chooseOption('Outside');
    const outsideStrokeBounds = await exactBounds(harness, 'AL Horizontal');
    expect(outsideStrokeBounds.width).toBe(firstInsideStrokeBounds.width);
    expect(outsideStrokeBounds.height).toBeCloseTo(
      firstInsideStrokeBounds.height,
      3,
    );
    const firstWithOutsideStroke = await exactBounds(harness, 'AL H A');
    expect(firstWithOutsideStroke.x - outsideStrokeBounds.x).toBeCloseTo(19, 3);
    expect(firstWithOutsideStroke.y - outsideStrokeBounds.y).toBeCloseTo(7, 3);
    await evidence('FIG-OBS-003', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      const child = await exactBounds(harness, 'AL H A');
      expect(bounds.width).toBe(firstInsideStrokeBounds.width);
      expect(child.x - bounds.x).toBeCloseTo(19, 3);
      expect(child.y - bounds.y).toBeCloseTo(7, 3);
    });
    await evidence('AL-E2E-BOX-002', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      const child = await exactBounds(harness, 'AL H A');
      expect(bounds.width).toBe(firstInsideStrokeBounds.width);
      expect(child.x - bounds.x).toBeCloseTo(19, 3);
    });
    await (await strokes.item(1).control('position')).chooseOption('Inside');
    await (await harness.editor.property('Per-side stroke width')).click();
    await (await harness.editor.property('Stroke 1 width top')).setNumber(1);
    await (await harness.editor.property('Stroke 1 width right')).setNumber(2);
    await (await harness.editor.property('Stroke 1 width bottom')).setNumber(3);
    await (await harness.editor.property('Stroke 1 width left')).setNumber(4);
    const perSideStrokeBounds = await exactBounds(harness, 'AL Horizontal');
    expect(perSideStrokeBounds.width).toBe(firstInsideStrokeBounds.width);
    expect(perSideStrokeBounds.height).toBeCloseTo(boxWithoutStroke.height, 3);
    const firstWithPerSideStroke = await exactBounds(harness, 'AL H A');
    expect(firstWithPerSideStroke.x - perSideStrokeBounds.x).toBeCloseTo(23, 3);
    expect(firstWithPerSideStroke.y - perSideStrokeBounds.y).toBeCloseTo(8, 3);
    await evidence('AL-E2E-BOX-004', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      const child = await exactBounds(harness, 'AL H A');
      expect(bounds.width).toBe(firstInsideStrokeBounds.width);
      expect(bounds.height).toBeCloseTo(boxWithoutStroke.height, 3);
      expect(child.x - bounds.x).toBeCloseTo(23, 3);
      expect(child.y - bounds.y).toBeCloseTo(8, 3);
    });
    await evidence('AL-PROBE-036', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      expect(bounds.width).toBe(firstInsideStrokeBounds.width);
      expect(bounds.height).toBeCloseTo(boxWithoutStroke.height, 3);
    });

    await (await strokes.item(1).control('opacity')).setNumber(0);
    const transparentStrokeBounds = await exactBounds(harness, 'AL Horizontal');
    const firstWithTransparentStroke = await exactBounds(harness, 'AL H A');
    expect(transparentStrokeBounds.width).toBe(firstInsideStrokeBounds.width);
    expect(
      firstWithTransparentStroke.x - transparentStrokeBounds.x,
    ).toBeCloseTo(19, 3);
    expect(
      firstWithTransparentStroke.y - transparentStrokeBounds.y,
    ).toBeCloseTo(7, 3);
    await evidence('AL-PROBE-082', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      const child = await exactBounds(harness, 'AL H A');
      expect(bounds.width).toBe(firstInsideStrokeBounds.width);
      expect(child.x - bounds.x).toBeCloseTo(19, 3);
    });
    await (await strokes.item(1).control('opacity')).setNumber(100);

    await (await harness.editor.property('Hide stroke 1')).click();
    const hiddenStrokeBounds = await exactBounds(harness, 'AL Horizontal');
    const firstWithHiddenStroke = await exactBounds(harness, 'AL H A');
    expect(hiddenStrokeBounds.width).toBe(firstInsideStrokeBounds.width);
    expect(firstWithHiddenStroke.x - hiddenStrokeBounds.x).toBeCloseTo(19, 3);
    expect(firstWithHiddenStroke.y - hiddenStrokeBounds.y).toBeCloseTo(7, 3);
    const hiddenStrokeEdge = await harness.editor.canvas.nodePixel(
      'AL Horizontal',
      { at: { x: 0.1, y: 0.5 } },
    );
    expectDifferentPixel(
      hiddenStrokeEdge,
      paintedInsideStroke,
      'a hidden stroke must stop painting as well as stop reserving layout',
    );
    await evidence('FIG-OBS-004', async () => {
      const bounds = await exactBounds(harness, 'AL Horizontal');
      const child = await exactBounds(harness, 'AL H A');
      expect(bounds.width).toBe(firstInsideStrokeBounds.width);
      expect(child.x - bounds.x).toBeCloseTo(19, 3);
    });
    await evidence('AL-E2E-BOX-010', async () => {
      expectDifferentPixel(
        hiddenStrokeEdge,
        paintedInsideStroke,
        'hidden stroke materiality evidence',
      );
    });
    await (await harness.editor.property('Show stroke 1')).click();

    const beforeEffect = await exactBounds(harness, 'AL Horizontal');
    await harness.editor.appearance('effect').add('Drop Shadow');
    await harness.editor.appearance('effect').waitForCount(1);
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(beforeEffect);
    await evidence('AL-E2E-BOX-007', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(beforeEffect);
    });
    await evidence('AL-PROBE-037', async () => {
      expect(await harness.editor.appearance('effect').count()).toBe(1);
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(beforeEffect);
    });

    // Equal Fill allocation is content-box based. Wrap two primitives through
    // the real command so each can own independent padding/stroke decoration.
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner']);
    await (await harness.editor.property('Width')).setNumber(400);
    // Measure one-line Fill allocation independently from wrapped row membership.
    await (await harness.editor.property('Wrap')).waitForValue('true');
    await (await harness.editor.property('Wrap')).click();
    await (await harness.editor.property('Wrap')).waitForValue('false');
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner',
      'AL Nested A',
    ]);
    await harness.input.keyboard.press('Shift+a');
    await harness.editor.renameSelectedLayer('AL Fill Padded');
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner',
      'AL Nested B',
    ]);
    await harness.input.keyboard.press('Shift+a');
    await harness.editor.renameSelectedLayer('AL Fill Plain');
    for (const name of ['AL Fill Padded', 'AL Fill Plain']) {
      await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner', name]);
      await (
        await harness.editor.property('Width sizing')
      ).chooseOption('Fill');
    }
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner',
      'AL Fill Padded',
    ]);
    await setUniformPadding(harness, 20);
    // Snapshot-preserving wrappers exclude strokes. Establish the included
    // layout box measured by the Fill assertions below.
    await (await harness.editor.property('Auto layout settings')).click();
    await (await harness.editor.property('Included')).click();
    await (await harness.editor.property('Included')).waitForValue('selected');
    await (await harness.editor.property('Auto layout settings')).click();
    const paddedStrokes = harness.editor.appearance('stroke');
    await paddedStrokes.add();
    await (await paddedStrokes.item(1).control('width')).setNumber(5);
    await (
      await paddedStrokes.item(1).control('position')
    ).chooseOption('Inside');
    const paddedFill = await exactBounds(harness, 'AL Fill Padded');
    const plainFill = await exactBounds(harness, 'AL Fill Plain');
    expect(paddedFill.width - 50).toBe(plainFill.width);
    await evidence('FIG-OBS-010', async () => {
      expect(paddedFill.width).toBeGreaterThan(plainFill.width);
      expect(paddedFill.width - 50).toBe(plainFill.width);
    });
    await evidence('FIG-OBS-011', async () => {
      expect(paddedFill.width - 50).toBe(plainFill.width);
    });
    await evidence('AL-E2E-SIZE-006', async () => {
      expect(paddedFill.width - 50).toBe(plainFill.width);
    });
    await evidence('AL-E2E-SIZE-007', async () => {
      expect(paddedFill.width).toBe(plainFill.width + 50);
    });
    await evidence('AL-E2E-SIZE-017', async () => {
      expect((await exactBounds(harness, 'AL Nested Inner')).width).toBe(400);
      expect(paddedFill.width - 50).toBe(plainFill.width);
    });
    await evidence('AL-PROBE-053', async () => {
      expect(paddedFill.width - 50).toBe(plainFill.width);
    });
    await evidence('AL-PROBE-087', async () => {
      expect((await exactBounds(harness, 'AL Nested Inner')).width).toBe(400);
    });

    const paddedBeforeParentStroke = await exactBounds(
      harness,
      'AL Fill Padded',
    );
    const plainBeforeParentStroke = await exactBounds(harness, 'AL Fill Plain');
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner']);
    const innerStrokes = harness.editor.appearance('stroke');
    await innerStrokes.add();
    await (await innerStrokes.item(1).control('width')).setNumber(9);
    await (
      await innerStrokes.item(1).control('position')
    ).chooseOption('Inside');
    const paddedAfterParentStroke = await exactBounds(
      harness,
      'AL Fill Padded',
    );
    const plainAfterParentStroke = await exactBounds(harness, 'AL Fill Plain');
    expect(paddedAfterParentStroke.x).toBeCloseTo(
      paddedBeforeParentStroke.x + 9,
      3,
    );
    expect(paddedAfterParentStroke.y).toBeCloseTo(
      paddedBeforeParentStroke.y + 9,
      3,
    );
    expect(paddedAfterParentStroke.width).toBeCloseTo(
      paddedBeforeParentStroke.width - 9,
      3,
    );
    expect(plainAfterParentStroke.width).toBeCloseTo(
      plainBeforeParentStroke.width - 9,
      3,
    );
    expect(
      paddedAfterParentStroke.width - plainAfterParentStroke.width,
    ).toBeCloseTo(50, 3);
    await evidence('FIG-OBS-012', async () => {
      expect(
        paddedAfterParentStroke.width - plainAfterParentStroke.width,
      ).toBeCloseTo(50, 3);
    });
    await evidence('AL-E2E-BOX-003', async () => {
      expect(paddedAfterParentStroke.x).toBeCloseTo(
        paddedBeforeParentStroke.x + 9,
        3,
      );
      expect(paddedAfterParentStroke.width).toBeCloseTo(
        paddedBeforeParentStroke.width - 9,
        3,
      );
    });

    await selectPath(harness, ['AL Vertical', 'AL V A']);
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 80 });
    await evidence('FIG-OBS-037', async () => {
      expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 80 });
    });
    await evidence('AL-E2E-SIZE-004', async () => {
      expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 80 });
    });
    await selectPath(harness, ['AL Vertical']);
    // Hug measures the fixed siblings (60), excluding the Fill child's previous
    // allocation (80), so repeated layout cannot feed allocation back into size.
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    await selectPath(harness, ['AL Vertical', 'AL V A']);
    await (await harness.editor.property('Width sizing')).waitForValue('fill');
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 60 });
    expect(
      await (await harness.editor.node('AL Vertical')).localSize(),
    ).toMatchObject({ width: 80 });
    await evidence('FIG-OBS-038', async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fill');
      expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 60 });
    });
    for (const name of ['AL V B', 'AL V C']) {
      await selectPath(harness, ['AL Vertical', name]);
      await (
        await harness.editor.property('Width sizing')
      ).chooseOption('Fill');
    }
    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    for (const name of ['AL V A', 'AL V B', 'AL V C']) {
      await selectPath(harness, ['AL Vertical', name]);
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
    }
    await evidence('FIG-OBS-039', async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
    });
    await evidence('AL-E2E-SIZE-005', async () => {
      expect(await exactBounds(harness, 'AL V C')).toMatchObject({ width: 60 });
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
    });
    await selectPath(harness, ['AL Plain Frame']);
    await (await harness.editor.property('Width')).setNumber(70);
    await (await harness.editor.property('Height')).setNumber(50);
    await harness.input.keyboard.press('Shift+a');
    await (await harness.editor.property('Width sizing')).waitForValue('hug');
    await (await harness.editor.property('Height sizing')).waitForValue('hug');
    expect(
      await (await harness.editor.node('AL Plain Frame')).localSize(),
    ).toEqual({ width: 70, height: 50 });
    await setUniformPadding(harness, 100);
    expect(
      await (await harness.editor.node('AL Plain Frame')).localSize(),
    ).toEqual({ width: 200, height: 200 });
  });

  it(title('F5'), async () => {
    const harness = await prepare();
    await selectPath(harness, ['AL Wrapped']);
    await setUniformPadding(harness, 0);
    for (const name of ['AL W B', 'AL W C', 'AL W D']) {
      await selectPath(harness, ['AL Wrapped', name]);
      await harness.input.clickControl(
        await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          `Hide layer ${name}`,
        ),
      );
    }
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Width')).setNumber(100);
    await (await harness.editor.property('Height')).setNumber(80);
    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    await (await harness.editor.property('Height sizing')).chooseOption('Hug');
    for (const angle of [0, 1, 30, 45, 89, 90, 135, 180] as const) {
      await selectPath(harness, ['AL Wrapped', 'AL W A']);
      await (await harness.editor.property('Rotation')).setNumber(angle);
      const radians = (angle * Math.PI) / 180;
      const expectedWidth =
        Math.round(
          (Math.abs(100 * Math.cos(radians)) +
            Math.abs(80 * Math.sin(radians))) *
            100,
        ) / 100;
      const expectedHeight =
        Math.round(
          (Math.abs(100 * Math.sin(radians)) +
            Math.abs(80 * Math.cos(radians))) *
            100,
        ) / 100;
      const wrapped = await exactBounds(harness, 'AL Wrapped');
      expect(wrapped.width).toBeCloseTo(expectedWidth, 1);
      expect(wrapped.height).toBeCloseTo(expectedHeight, 1);
    }
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Rotation')).setNumber(45);
    await evidence('FIG-OBS-018', async () => {
      const wrapped = await exactBounds(harness, 'AL Wrapped');
      expect(wrapped.width).toBeCloseTo(127.28, 1);
      expect(wrapped.height).toBeCloseTo(127.28, 1);
    });
    await evidence('FIG-OBS-059', async () => {
      const wrapped = await exactBounds(harness, 'AL Wrapped');
      expect(wrapped.width).toBeCloseTo(127.28, 1);
      expect(wrapped.height).toBeCloseTo(127.28, 1);
    });
    const singleResolved = await exactBounds(harness, 'AL Wrapped');
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Hide layer AL W A',
      ),
    );
    expect(await exactBounds(harness, 'AL Wrapped')).toEqual(singleResolved);
    await evidence('FIG-OBS-022', async () => {
      expect(await exactBounds(harness, 'AL Wrapped')).toEqual(singleResolved);
    });
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Show layer AL W A',
      ),
    );
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Toggle size limits')).click();
    await (await harness.editor.property('Min width')).setNumber(150);
    await evidence('FIG-OBS-021', async () => {
      const wrapped = await exactBounds(harness, 'AL Wrapped');
      expect(wrapped.width).toBeCloseTo(162.63, 1);
      expect(wrapped.height).toBeCloseTo(162.63, 1);
    });
    await (await harness.editor.property('Min width')).setNumber(0);
    await (await harness.editor.property('Width')).setNumber(60);
    await (await harness.editor.property('Height')).setNumber(60);
    await (await harness.editor.property('Rotation')).setNumber(0);
    for (const name of ['AL W B', 'AL W C', 'AL W D']) {
      await harness.input.clickControl(
        await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          `Show layer ${name}`,
        ),
      );
    }
    await selectPath(harness, ['AL Wrapped']);
    await setUniformPadding(harness, 10);
    await (await harness.editor.property('Width')).setNumber(160);
    await (await harness.editor.property('Height')).setNumber(160);

    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Width')).setNumber(150);
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    // Cross-axis Fill is not offered while wrapping, which leaves Height with
    // only Fixed and therefore no sizing chooser at all.
    const expectNoCrossFill = async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Height sizing',
      );
    };
    await expectNoCrossFill();
    await evidence('FIG-OBS-047', expectNoCrossFill);
    await evidence('AL-PROBE-032', expectNoCrossFill);
    await selectPath(harness, ['AL Wrapped']);
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Height')).setNumber(80);
    await selectPath(harness, ['AL Wrapped', 'AL W B']);
    await (await harness.editor.property('Height')).setNumber(100);
    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Height sizing')).chooseOption('Hug');
    await (await harness.editor.property('Center Left alignment')).click();
    expect(await exactBounds(harness, 'AL Wrapped')).toMatchObject({
      height: 190,
    });
    expect(
      (await exactBounds(harness, 'AL W A')).y -
        (await exactBounds(harness, 'AL Wrapped')).y,
    ).toBe(20);
    await evidence('FIG-OBS-013', async () => {
      expect(await exactBounds(harness, 'AL Wrapped')).toMatchObject({
        height: 190,
      });
    });
    await evidence('FIG-OBS-024', async () => {
      expect(
        (await exactBounds(harness, 'AL W A')).y -
          (await exactBounds(harness, 'AL Wrapped')).y,
      ).toBe(20);
    });
    await (await harness.editor.property('Height')).setNumber(160);
    await (await harness.editor.property('Top Left alignment')).click();
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Height')).setNumber(60);
    await selectPath(harness, ['AL Wrapped', 'AL W B']);
    await (await harness.editor.property('Height')).setNumber(60);
    await selectPath(harness, ['AL Wrapped']);
    const exactFitA = await exactBounds(harness, 'AL W A');
    const exactFitB = await exactBounds(harness, 'AL W B');
    expect(exactFitB.y).toBe(exactFitA.y);
    await (await harness.editor.property('Width')).setNumber(149);
    expect((await exactBounds(harness, 'AL W B')).y).toBeGreaterThan(
      (await exactBounds(harness, 'AL W A')).y,
    );
    await (await harness.editor.property('Width')).setNumber(151);
    expect((await exactBounds(harness, 'AL W B')).y).toBe(
      (await exactBounds(harness, 'AL W A')).y,
    );
    await evidence('FIG-OBS-023', async () => {
      expect((await exactBounds(harness, 'AL W B')).y).toBe(
        (await exactBounds(harness, 'AL W A')).y,
      );
    });
    await evidence('AL-E2E-WRAP-001', async () => {
      await selectPath(harness, ['AL Wrapped']);
      await (await harness.editor.property('Width')).waitForValue('151');
    });

    // An oversized first item owns one non-empty line; later items retain
    // stable order and continue on subsequent lines.
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Width')).setNumber(200);
    expect((await exactBounds(harness, 'AL W B')).y).toBeGreaterThan(
      (await exactBounds(harness, 'AL W A')).y,
    );
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Wrapped', 'AL W A'],
        ['AL Wrapped', 'AL W B'],
        ['AL Wrapped', 'AL W C'],
        ['AL Wrapped', 'AL W D'],
      ]),
    ).toEqual(['AL W D', 'AL W C', 'AL W B', 'AL W A']);
    await (await harness.editor.property('Width')).setNumber(60);

    const oversizedPositions: string[] = ['AL W A'];
    for (const name of ['AL W B', 'AL W C', 'AL W D']) {
      await selectPath(harness, ['AL Wrapped', name]);
      await (await harness.editor.property('Width')).setNumber(200);
      const ys = await nodeYs(harness, [
        'AL W A',
        'AL W B',
        'AL W C',
        'AL W D',
      ]);
      expect(ys).toEqual([...ys].sort((left, right) => left - right));
      expect(await exactBounds(harness, name)).toMatchObject({ width: 200 });
      oversizedPositions.push(name);
      await (await harness.editor.property('Width')).setNumber(60);
    }
    await evidence('AL-E2E-WRAP-002', () => {
      expect(oversizedPositions).toEqual([
        'AL W A',
        'AL W B',
        'AL W C',
        'AL W D',
      ]);
    });

    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    const hugLineY = (await exactBounds(harness, 'AL W A')).y;
    for (const name of ['AL W B', 'AL W C', 'AL W D']) {
      expect((await exactBounds(harness, name)).y).toBe(hugLineY);
    }
    await evidence('AL-E2E-WRAP-007', async () => {
      expect((await exactBounds(harness, 'AL W D')).y).toBe(hugLineY);
    });
    await (await harness.editor.property('Width')).setNumber(160);
    await (await harness.editor.property('Gap')).setNumber(10);
    await (await harness.editor.property('Row gap')).setNumber(20);
    await (await harness.editor.property('Vertical layout')).click();
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Wrap',
    );
    await (await harness.editor.property('Gap')).waitForValue('20');
    await (await harness.editor.property('Horizontal layout')).click();
    await (await harness.editor.property('Wrap')).waitForValue('false');
    await evidence('AL-E2E-WRAP-008', async () => {
      await (await harness.editor.property('Gap')).waitForValue('20');
      await (await harness.editor.property('Wrap')).waitForValue('false');
    });
    await (await harness.editor.property('Wrap')).click();
    await (await harness.editor.property('Gap')).setNumber(10);

    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Rotation')).setNumber(45);
    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Width')).setNumber(175);
    expect((await exactBounds(harness, 'AL W B')).y).toBe(
      (await exactBounds(harness, 'AL W A')).y,
    );
    await (await harness.editor.property('Width')).setNumber(174);
    expect((await exactBounds(harness, 'AL W B')).y).toBeGreaterThan(
      (await exactBounds(harness, 'AL W A')).y,
    );
    await evidence('AL-E2E-WRAP-006', async () => {
      expect((await exactBounds(harness, 'AL W B')).y).toBeGreaterThan(
        (await exactBounds(harness, 'AL W A')).y,
      );
    });
    await evidence('AL-PROBE-039', async () => {
      await (await harness.editor.property('Width')).waitForValue('174');
    });
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Rotation')).setNumber(0);
    await selectPath(harness, ['AL Wrapped']);
    await (await harness.editor.property('Width')).setNumber(160);

    for (const name of ['AL W A', 'AL W B', 'AL W C', 'AL W D']) {
      await selectPath(harness, ['AL Wrapped', name]);
      await (
        await harness.editor.property('Width sizing')
      ).chooseOption('Fill');
    }
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await (await harness.editor.property('Toggle size limits')).click();
    await (await harness.editor.property('Max width')).setNumber(62);
    await evidence('AL-E2E-WRAP-004', async () => {
      expect(await exactBounds(harness, 'AL W A')).toMatchObject({ width: 62 });
      expect(await exactBounds(harness, 'AL W B')).toMatchObject({ width: 68 });
      expect(await exactBounds(harness, 'AL W C')).toMatchObject({ width: 65 });
      expect(await exactBounds(harness, 'AL W D')).toMatchObject({ width: 65 });
    });

    const exclusionChecks: string[] = [];
    const wrappedTreePaths = ['AL W A', 'AL W B', 'AL W C', 'AL W D'].map(
      (name) => ['AL Wrapped', name] as const,
    );
    for (const name of ['AL W A', 'AL W B', 'AL W C', 'AL W D']) {
      await selectPath(harness, ['AL Wrapped', name]);
      await (await harness.editor.property('Toggle absolute position')).click();
      expect(await harness.editor.layerTreeOrder(wrappedTreePaths)).toEqual([
        'AL W D',
        'AL W C',
        'AL W B',
        'AL W A',
      ]);
      exclusionChecks.push(`absolute:${name}`);
      await (await harness.editor.property('Toggle absolute position')).click();
      await harness.input.clickControl(
        await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          `Hide layer ${name}`,
        ),
      );
      expect(await harness.editor.layerTreeOrder(wrappedTreePaths)).toEqual([
        'AL W D',
        'AL W C',
        'AL W B',
        'AL W A',
      ]);
      exclusionChecks.push(`hidden:${name}`);
      await harness.input.clickControl(
        await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          `Show layer ${name}`,
        ),
      );
    }
    await evidence('AL-E2E-WRAP-005', () => {
      expect(exclusionChecks).toHaveLength(8);
      expect(new Set(exclusionChecks).size).toBe(8);
    });

    // Keep the initial island on two lines while making each resolved width
    // explicit. The multi-selection sizing mode is covered above; setting the
    // concrete widths per child avoids conflating it with the repack probe.
    for (const name of ['AL W B', 'AL W C', 'AL W D']) {
      await selectPath(harness, ['AL Wrapped', name]);
      await (
        await harness.editor.property('Width sizing')
      ).chooseOption('Fixed');
      await (await harness.editor.property('Width')).setNumber(60);
      expect(await exactBounds(harness, name)).toMatchObject({ width: 60 });
    }

    // Paint opacity never changes flow participation; absolute participation
    // does, and one undo restores the exact prior island geometry.
    const wrappedBeforeOpacity = await exactBounds(harness, 'AL Wrapped');
    const bBeforeOpacity = await exactBounds(harness, 'AL W B');
    await selectPath(harness, ['AL Wrapped', 'AL W B']);
    await (await harness.editor.property('Opacity')).setNumber(0);
    expect(await exactBounds(harness, 'AL Wrapped')).toEqual(
      wrappedBeforeOpacity,
    );
    expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    await evidence('FIG-OBS-016', async () => {
      expect(await exactBounds(harness, 'AL Wrapped')).toEqual(
        wrappedBeforeOpacity,
      );
      expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    });
    await evidence('AL-E2E-PART-001', async () => {
      await (await harness.editor.property('Opacity')).waitForValue('0');
    });
    await (await harness.editor.property('Toggle absolute position')).click();
    const aWithAbsoluteB = await exactBounds(harness, 'AL W A');
    await waitUntilValue(
      async () => observedValue((await exactBounds(harness, 'AL W C')).y),
      (y) => y === aWithAbsoluteB.y,
      { description: 'wrapped siblings to repack after absolute positioning' },
    );
    const cWithoutB = await exactBounds(harness, 'AL W C');
    expect(cWithoutB.y).toBe(aWithAbsoluteB.y);
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    await evidence('FIG-OBS-015', async () => {
      expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
      expect(cWithoutB.y).toBe((await exactBounds(harness, 'AL W A')).y);
    });
    await evidence('AL-E2E-PART-003', async () => {
      expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    });
    await (await harness.editor.property('Opacity')).setNumber(100);

    // Layers owns visibility. A hidden child remains structurally addressable
    // but leaves the flow, and showing it restores the exact wrapped island.
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Hide layer AL W B',
      ),
    );
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Show layer AL W B',
    );
    expect((await exactBounds(harness, 'AL W C')).y).toBe(
      (await exactBounds(harness, 'AL W A')).y,
    );
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Show layer AL W B',
      ),
    );
    expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    await evidence('FIG-OBS-017', async () => {
      expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    });
    await evidence('AL-E2E-PART-002', async () => {
      expect(await exactBounds(harness, 'AL W B')).toEqual(bBeforeOpacity);
    });

    // Clipping is a paint/hit projection only. Put a real absolute child over
    // the parent's right edge, then prove both its authored geometry and the
    // parent's layout box stay byte-for-byte stable while the outside pixel
    // and the real canvas hit disappear.
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    const flowC = await exactBounds(harness, 'AL H C');
    const flowX = await harness.editor.property('X');
    const flowY = await harness.editor.property('Y');
    const flowXValue = await flowX.value();
    const flowYValue = await flowY.value();
    await flowX.click();
    await harness.input.keyboard.press('Meta+a');
    await harness.input.keyboard.type('999');
    await harness.input.keyboard.press('Enter');
    await flowX.waitForValue(flowXValue);
    await flowY.click();
    await harness.input.keyboard.press('Meta+a');
    await harness.input.keyboard.type('999');
    await harness.input.keyboard.press('Enter');
    await flowY.waitForValue(flowYValue);
    expect(await exactBounds(harness, 'AL H C')).toEqual(flowC);
    await (await harness.editor.property('Toggle absolute position')).click();
    expect(await (await harness.editor.property('X')).enabled()).toBe(true);
    expect(await (await harness.editor.property('Y')).enabled()).toBe(true);
    await (await harness.editor.property('X')).setNumber(100);
    await (await harness.editor.property('Y')).setNumber(50);
    await (await harness.editor.property('Toggle absolute position')).click();
    expect(await exactBounds(harness, 'AL H C')).toEqual(flowC);
    await evidence('FIG-OBS-053', async () => {
      await (await harness.editor.property('X')).waitForValue(flowXValue);
      expect(await exactBounds(harness, 'AL H C')).toEqual(flowC);
    });
    await evidence('AL-PROBE-041', async () => {
      await (await harness.editor.property('Y')).waitForValue(flowYValue);
      expect(await exactBounds(harness, 'AL H C')).toEqual(flowC);
    });
    await (await harness.editor.property('Toggle absolute position')).click();
    const clipParent = await exactBounds(harness, 'AL Horizontal');
    await (await harness.editor.property('X')).setNumber(clipParent.width - 20);
    await (await harness.editor.property('Y')).setNumber(10);
    const overflowingChild = await exactBounds(harness, 'AL H C');
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Clip content')).waitForValue('false');
    const unclippedOutside = await harness.editor.canvas.nodePixel('AL H C', {
      at: { x: 0.6, y: 0.5 },
    });
    await (
      await harness.editor.node('AL H C')
    ).click({ at: { x: 0.6, y: 0.5 } });
    await harness.editor.waitForSelectedNames(['AL H C']);
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Clip content')).click();
    await (await harness.editor.property('Clip content')).waitForValue('true');
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(clipParent);
    expect(await exactBounds(harness, 'AL H C')).toEqual(overflowingChild);
    const clippedOutside = await harness.editor.canvas.nodePixel('AL H C', {
      at: { x: 0.6, y: 0.5 },
    });
    expectDifferentPixel(
      unclippedOutside,
      clippedOutside,
      'Clip content must remove paint outside the layout box',
    );
    await (
      await harness.editor.node('AL H C')
    ).click({ at: { x: 0.6, y: 0.5 } });
    await harness.editor.waitForSelectedNames([]);
    await evidence('AL-E2E-BOX-008', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(clipParent);
      expect(await exactBounds(harness, 'AL H C')).toEqual(overflowingChild);
      expectDifferentPixel(
        unclippedOutside,
        clippedOutside,
        'clip paint evidence',
      );
      await harness.editor.waitForSelectedNames([]);
    });

    // Absolute children expose the ordinary constraint controls even inside an
    // Auto Layout parent. Right+Bottom resolves after the parent's final size.
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (await harness.editor.property('Toggle constraints')).click();
    await (await harness.editor.property('Horizontal')).chooseOption('Right');
    await (await harness.editor.property('Vertical')).chooseOption('Bottom');
    const constrainedBefore = await exactBounds(harness, 'AL H C');
    const constrainedParentBefore = await exactBounds(harness, 'AL Horizontal');
    await selectPath(harness, ['AL Horizontal']);
    await (
      await harness.editor.handle('AL Horizontal — bottom right resize handle')
    ).dragBy({ x: 40, y: 30 });
    const constrainedAfter = await exactBounds(harness, 'AL H C');
    expect(constrainedAfter).toMatchObject({
      x: constrainedBefore.x + 40,
      y: constrainedBefore.y + 30,
      width: constrainedBefore.width,
      height: constrainedBefore.height,
    });
    expect(await exactBounds(harness, 'AL Horizontal')).toMatchObject({
      width: constrainedParentBefore.width + 40,
      height: constrainedParentBefore.height + 30,
    });
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL H C')).toEqual(constrainedBefore);
    await evidence('AL-E2E-PART-004', async () => {
      expect(await exactBounds(harness, 'AL H C')).toEqual(constrainedBefore);
    });

    // Horizontal and vertical constraint resolution is separable. Exercise
    // every UI mapping once here (plus Right+Bottom above), while the engine
    // resolver owns the exhaustive 25-pair cross-product. This keeps the
    // product journey below the shared hang budget without losing a mode.
    const representativeConstraintPairs = [
      ['Left', 'min', 'Top', 'min'],
      ['Center', 'center', 'Center', 'center'],
      ['Left & right', 'stretch', 'Top & bottom', 'stretch'],
      ['Scale', 'scale', 'Scale', 'scale'],
    ] as const;
    const expectWithinNativePixel = (actual: number, expected: number) => {
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.5);
    };
    const expectedAxis = (
      mode: 'min' | 'center' | 'max' | 'stretch' | 'scale',
      position: number,
      size: number,
      parentPosition: number,
      parentSize: number,
      delta: number,
    ) => {
      if (mode === 'center') return [position + delta / 2, size] as const;
      if (mode === 'max') return [position + delta, size] as const;
      if (mode === 'stretch') return [position, size + delta] as const;
      if (mode === 'scale') {
        const scale = (parentSize + delta) / parentSize;
        return [
          parentPosition + (position - parentPosition) * scale,
          size * scale,
        ] as const;
      }
      return [position, size] as const;
    };
    const verifiedConstraintPairs: string[] = ['max/max'];
    for (const [
      horizontalLabel,
      horizontalMode,
      verticalLabel,
      verticalMode,
    ] of representativeConstraintPairs) {
      await selectPath(harness, ['AL Horizontal', 'AL H C']);
      await (
        await harness.editor.property('Horizontal')
      ).chooseOption(horizontalLabel);
      await (
        await harness.editor.property('Vertical')
      ).chooseOption(verticalLabel);
      const childBefore = await exactBounds(harness, 'AL H C');
      const parentBefore = await exactBounds(harness, 'AL Horizontal');
      const [expectedX, expectedWidth] = expectedAxis(
        horizontalMode,
        childBefore.x,
        childBefore.width,
        parentBefore.x,
        parentBefore.width,
        40,
      );
      const [expectedY, expectedHeight] = expectedAxis(
        verticalMode,
        childBefore.y,
        childBefore.height,
        parentBefore.y,
        parentBefore.height,
        30,
      );
      await selectPath(harness, ['AL Horizontal']);
      await (
        await harness.editor.handle(
          'AL Horizontal — bottom right resize handle',
        )
      ).dragBy({ x: 40, y: 30 });
      const childAfter = await exactBounds(harness, 'AL H C');
      expectWithinNativePixel(childAfter.x, expectedX);
      expectWithinNativePixel(childAfter.y, expectedY);
      expectWithinNativePixel(childAfter.width, expectedWidth);
      expectWithinNativePixel(childAfter.height, expectedHeight);
      verifiedConstraintPairs.push(`${horizontalMode}/${verticalMode}`);
      await harness.input.keyboard.press('Meta+z');
      expect(await exactBounds(harness, 'AL H C')).toEqual(childBefore);
    }
    await evidence('FIG-OBS-054', () => {
      expect(verifiedConstraintPairs).toEqual([
        'max/max',
        'min/min',
        'center/center',
        'stretch/stretch',
        'scale/scale',
      ]);
    });
    await evidence('AL-PROBE-040', () => {
      expect(new Set(verifiedConstraintPairs).size).toBe(5);
    });
  });

  it(title('F5b'), async () => {
    const harness = await prepare();

    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (await harness.editor.property('Toggle absolute position')).click();
    await (await harness.editor.property('X')).setNumber(280);
    await (await harness.editor.property('Y')).setNumber(10);
    await (await harness.editor.property('Toggle constraints')).click();
    await (await harness.editor.property('Horizontal')).chooseOption('Scale');
    await (await harness.editor.property('Vertical')).chooseOption('Scale');

    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Clip content')).waitForValue('false');
    await (await harness.editor.property('Width')).setNumber(100);
    await (await harness.editor.property('Gap')).setNumber(10);
    await (await harness.editor.property('Top Right alignment')).click();
    const overflowAUnclipped = await exactBounds(harness, 'AL H A');
    const overflowBUnclipped = await exactBounds(harness, 'AL H B');
    expect(overflowAUnclipped.x).toBeLessThan(
      (await exactBounds(harness, 'AL Horizontal')).x,
    );
    await (await harness.editor.property('Clip content')).click();
    expect(await exactBounds(harness, 'AL H A')).toEqual(overflowAUnclipped);
    expect(await exactBounds(harness, 'AL H B')).toEqual(overflowBUnclipped);
    await evidence('FIG-OBS-042', async () => {
      expect(await exactBounds(harness, 'AL H A')).toEqual(overflowAUnclipped);
      expect(await exactBounds(harness, 'AL H B')).toEqual(overflowBUnclipped);
    });
    await evidence('AL-PROBE-084', async () => {
      expect((await exactBounds(harness, 'AL H A')).x).toBeLessThan(
        (await exactBounds(harness, 'AL Horizontal')).x,
      );
    });
    await (await harness.editor.property('Width')).setNumber(300);
    await (await harness.editor.property('Top Left alignment')).click();

    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    const absoluteIsland = await exactBounds(harness, 'AL Horizontal');
    const visibleAbsolutePixel = await harness.editor.canvas.nodePixel(
      'AL H C',
      {
        at: { x: 0.25, y: 0.5 },
      },
    );
    await (await harness.editor.property('Fill 1 opacity')).setNumber(0);
    const transparentAbsolutePixel = await harness.editor.canvas.nodePixel(
      'AL H C',
      {
        at: { x: 0.25, y: 0.5 },
      },
    );
    expectDifferentPixel(
      visibleAbsolutePixel,
      transparentAbsolutePixel,
      'transparent absolute paint evidence',
    );
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(absoluteIsland);
    await (await harness.editor.property('Fill 1 opacity')).setNumber(100);
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Hide layer AL H C',
      ),
    );
    expect(await exactBounds(harness, 'AL Horizontal')).toEqual(absoluteIsland);
    await evidence('AL-E2E-PART-006', async () => {
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(
        absoluteIsland,
      );
      expectDifferentPixel(
        visibleAbsolutePixel,
        transparentAbsolutePixel,
        'absolute visibility evidence',
      );
    });
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Show layer AL H C',
      ),
    );

    // Transformed flow children reserve their exact world-axis border-box
    // envelope. Flipping is paint-only and must not perturb that reservation.
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    for (const [angle, expectedAdvance] of [
      [0, 70],
      [1, 71.04],
      [30, 91.96],
      [45, 94.85],
      [89, 71.04],
      [90, 70],
      [135, 94.85],
      [180, 70],
    ] as const) {
      await (await harness.editor.property('Rotation')).setNumber(angle);
      const rotatedA = await exactBounds(harness, 'AL H A');
      const rotatedB = await exactBounds(harness, 'AL H B');
      expect(Math.round((rotatedB.x - rotatedA.x) * 100) / 100).toBe(
        expectedAdvance,
      );
    }
    await (await harness.editor.property('Rotation')).setNumber(45);
    const bAfterRotation = await exactBounds(harness, 'AL H B');
    await (await harness.editor.property('Flip horizontal')).click();
    expect(await exactBounds(harness, 'AL H B')).toEqual(bAfterRotation);
    await evidence('AL-E2E-BOX-006', async () => {
      expect(await exactBounds(harness, 'AL H B')).toEqual(bAfterRotation);
    });
    await evidence('AL-PROBE-038', async () => {
      expect(await exactBounds(harness, 'AL H B')).toEqual(bAfterRotation);
    });
    await (await harness.editor.property('Rotation')).setNumber(0);
    await evidence('AL-E2E-BOX-005', async () => {
      const unrotatedA = await exactBounds(harness, 'AL H A');
      expect(unrotatedA.width).toBeCloseTo(60, 3);
      expect(unrotatedA.height).toBeCloseTo(60, 3);
    });
    await selectPath(harness, ['AL Horizontal']);
    const parentBeforeRotation = await exactBounds(harness, 'AL Horizontal');
    await (await harness.editor.property('Rotation')).setNumber(90);
    const parentAfterRotation = await exactBounds(harness, 'AL Horizontal');
    expect(parentAfterRotation.width).toBeCloseTo(
      parentBeforeRotation.height,
      3,
    );
    expect(parentAfterRotation.height).toBeCloseTo(
      parentBeforeRotation.width,
      3,
    );
    const worldA = await exactBounds(harness, 'AL H A');
    const worldB = await exactBounds(harness, 'AL H B');
    expect(Math.abs(worldB.y - worldA.y)).toBeCloseTo(70, 3);
    await evidence('FIG-OBS-060', async () => {
      expect(parentAfterRotation.width).toBeCloseTo(
        parentBeforeRotation.height,
        3,
      );
      expect(parentAfterRotation.height).toBeCloseTo(
        parentBeforeRotation.width,
        3,
      );
    });
    await evidence('AL-E2E-BOX-011', async () => {
      expect(Math.abs(worldB.y - worldA.y)).toBeCloseTo(70, 3);
    });
    await evidence('AL-PROBE-092', async () => {
      expect(Math.abs(worldB.y - worldA.y)).toBeCloseTo(70, 3);
    });
    await (await harness.editor.property('Rotation')).setNumber(0);

    // Negative gap creates a real overlap. The canvas click at the common
    // coordinate follows the default last-on-top stacking.
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Gap')).setNumber(-40);
    await (
      await harness.editor.node('AL H B')
    ).click({ at: { x: 0.1, y: 0.5 } });
    await harness.editor.waitForSelectedNames(['AL H B']);

    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (
      await harness.editor.property('Toggle absolute position')
    ).waitForValue('true');
    await (await harness.editor.property('X')).setNumber(30);
    await (await harness.editor.property('Y')).setNumber(10);
    await harness.editor.dragLayerPath(
      ['AL Horizontal', 'AL H A'],
      ['AL Horizontal', 'AL H C'],
      // The panel is reverse structural order. This first public reorder moves
      // the absolute child across one flow sibling.
      'before',
    );
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Horizontal', 'AL H A'],
        ['AL Horizontal', 'AL H C'],
        ['AL Horizontal', 'AL H B'],
      ]),
    ).toEqual(['AL H A', 'AL H C', 'AL H B']);
    await harness.editor.dragLayerPath(
      ['AL Horizontal', 'AL H B'],
      ['AL Horizontal', 'AL H A'],
      // Moving B above A restores flow A -> B while leaving absolute C at
      // structural index 0.
      'before',
    );
    const overlapOrder = await harness.editor.layerTreeOrder([
      ['AL Horizontal', 'AL H C'],
      ['AL Horizontal', 'AL H A'],
      ['AL Horizontal', 'AL H B'],
    ]);
    expect(overlapOrder).toEqual(['AL H B', 'AL H A', 'AL H C']);
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (
      await harness.editor.property('Toggle absolute position')
    ).waitForValue('true');

    for (const name of ['AL Wrapped', 'AL Vertical', 'AL Horizontal']) {
      await selectPath(harness, [name]);
      await harness.input.keyboard.press('ArrowLeft');
    }
    await harness.editor.dragLayerPath(
      ['AL Loose One'],
      ['AL Nested Outer'],
      'inside',
    );
    const ancestorVisible = await exactBounds(harness, 'AL Nested Outer');
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Hide layer AL Nested Inner',
      ),
    );
    const ancestorHidden = await exactBounds(harness, 'AL Nested Outer');
    expect(ancestorHidden.width).toBeLessThan(ancestorVisible.width);
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Show layer AL Nested Inner',
      ),
    );
    expect(await exactBounds(harness, 'AL Nested Outer')).toEqual(
      ancestorVisible,
    );
    await evidence('FIG-OBS-062', async () => {
      expect(ancestorHidden.width).toBeLessThan(ancestorVisible.width);
      expect(await exactBounds(harness, 'AL Nested Outer')).toEqual(
        ancestorVisible,
      );
    });
    await evidence('AL-E2E-PART-007', async () => {
      expect(ancestorHidden.width).toBeLessThan(ancestorVisible.width);
    });
    await evidence('AL-PROBE-080', async () => {
      expect(await exactBounds(harness, 'AL Nested Outer')).toEqual(
        ancestorVisible,
      );
    });

    await selectPath(harness, ['AL Nested Outer']);
    const nestedWorldBefore = await exactBounds(harness, 'AL Nested Outer');
    await (await harness.editor.property('Rotation')).setNumber(90);
    await selectPath(harness, ['AL Nested Outer', 'AL Nested Inner']);
    const nestedLocalBefore = await exactBounds(harness, 'AL Nested Inner');
    await (await harness.editor.property('Rotation')).setNumber(90);
    const nestedLocalAfter = await exactBounds(harness, 'AL Nested Inner');
    expect(nestedLocalAfter.width).toBe(nestedLocalBefore.height);
    expect(nestedLocalAfter.height).toBe(nestedLocalBefore.width);
    await (await harness.editor.property('Rotation')).setNumber(0);
    await selectPath(harness, ['AL Nested Outer']);
    await (await harness.editor.property('Rotation')).setNumber(0);
    expect(await exactBounds(harness, 'AL Nested Outer')).toEqual(
      nestedWorldBefore,
    );
    await evidence('FIG-OBS-064', async () => {
      expect(await exactBounds(harness, 'AL Nested Outer')).toEqual(
        nestedWorldBefore,
      );
    });

    const d = await harness.editor.node('AL W D');
    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    const baseline = await harness.editor.layerTreeOrder([
      ['AL Wrapped', 'AL W A'],
      ['AL Wrapped', 'AL W B'],
      ['AL Wrapped', 'AL W C'],
      ['AL Wrapped', 'AL W D'],
    ]);
    await d.dragAndCancel({ by: { x: -80, y: -80 } });
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Wrapped', 'AL W A'],
        ['AL Wrapped', 'AL W B'],
        ['AL Wrapped', 'AL W C'],
        ['AL Wrapped', 'AL W D'],
      ]),
    ).toEqual(baseline);
    await d.dragBy({ x: -80, y: -80 });
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Wrapped', 'AL W A'],
        ['AL Wrapped', 'AL W B'],
        ['AL Wrapped', 'AL W C'],
        ['AL Wrapped', 'AL W D'],
      ]),
    ).toEqual(['AL W C', 'AL W B', 'AL W A', 'AL W D']);
    const reorderedD = await exactBounds(harness, 'AL W D');
    const reorderedA = await exactBounds(harness, 'AL W A');
    expect(reorderedD.x).toBeLessThan(reorderedA.x);
    expect(reorderedD.y).toBe(reorderedA.y);

    const child = await harness.editor.node('AL H A');
    // A, B, and absolute C overlap after the reorders above. Start from
    // A's exposed left edge so this gesture exercises A's reparenting rather
    // than correctly picking a topmost overlapping sibling at A's center.
    const childBounds = await child.bounds();
    const exposedStart = {
      x: childBounds.x + childBounds.width * 0.1,
      y: childBounds.y + childBounds.height * 0.5,
    };
    await harness.input.dragBounds({
      bounds: {
        // Park the root-level child on exposed canvas, not underneath the
        // open Layers panel, so the follow-up canvas drag remains physical.
        x: exposedStart.x - 100,
        y: exposedStart.y,
        width: 100,
        height: 120,
      },
      from: { x: 1, y: 0 },
      to: { x: 0, y: 1 },
    });
    await selectPath(harness, ['AL H A']);
    await child.dragBy({ x: 140, y: -110 });
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await harness.input.keyboard.press('Meta+z');
    await harness.input.keyboard.press('Meta+Shift+z');
    await selectPath(harness, ['AL Horizontal']);
    await harness.editor.renameSelectedLayer('AL Overlap Original');
    const overlapOriginal = await exactBounds(harness, 'AL Overlap Original');
    const overlapSelection = await harness.editor.selectionSnapshot();
    await harness.input.keyboard.press('Meta+d');
    await harness.editor.waitForSelectionChange(overlapSelection);
    await harness.editor.renameSelectedLayer('AL Overlap Copy');
    expect(await exactBounds(harness, 'AL Overlap Copy')).toMatchObject({
      width: overlapOriginal.width,
      height: overlapOriginal.height,
    });
    await (await harness.editor.property('Gap')).waitForValue('-40');
    await reloadAt100Percent(harness);
    await selectPath(harness, ['AL Overlap Copy']);
    await (await harness.editor.property('Gap')).waitForValue('-40');
    await evidence('FIG-OBS-056', async () => {
      const copyAfterReload = await exactBounds(harness, 'AL Overlap Copy');
      expect(copyAfterReload.width).toBeCloseTo(overlapOriginal.width, 3);
      expect(copyAfterReload.height).toBeCloseTo(overlapOriginal.height, 3);
      await (await harness.editor.property('Gap')).waitForValue('-40');
    });
    await evidence('AL-E2E-SAFE-005', async () => {
      const copyAfterReload = await exactBounds(harness, 'AL Overlap Copy');
      expect(copyAfterReload.width).toBeCloseTo(overlapOriginal.width, 3);
      expect(copyAfterReload.height).toBeCloseTo(overlapOriginal.height, 3);
    });
  });

  // Skipped until the Scale tool (K) exists: Cmd-resize ignores constraints.
  it.skip('F5b scale — the Scale tool scales Auto Layout lengths', async () => {
    const harness = await prepare();

    // Figma's Scale tool (K) scales authored Auto Layout lengths and the subtree
    // while preserving sizing modes; a missing row gap stays linked and shows the column gap.
    await selectPath(harness, ['AL Plain Frame']);
    await harness.input.keyboard.press('Shift+a');
    await (await harness.editor.property('Width sizing')).chooseOption('Fixed');
    await (await harness.editor.property('Width')).setNumber(200);
    await (await harness.editor.property('Gap')).setNumber(60);
    await setUniformPadding(harness, 10);
    await (await harness.editor.property('Wrap')).click();
    await (await harness.editor.property('Row gap')).waitForValue('60');
    await harness.editor.dragLayerPath(
      ['AL Loose Three'],
      ['AL Plain Frame'],
      'inside',
    );
    await selectPath(harness, ['AL Plain Frame']);
    const semanticScaleBefore = await exactBounds(harness, 'AL Plain Frame');
    const semanticScaleChildBefore = await exactBounds(
      harness,
      'AL Loose Three',
    );
    await harness.input.keyboard.press('k');
    await (
      await harness.editor.handle('AL Plain Frame — bottom right resize handle')
    ).dragBy({
      x: -semanticScaleBefore.width / 2,
      y: -semanticScaleBefore.height / 2,
    });
    await (await harness.editor.property('Gap')).waitForValue('30');
    await waitForUniformPadding(harness, '5');
    await (await harness.editor.property('Row gap')).waitForValue('30');
    await (await harness.editor.property('Width sizing')).waitForValue('fixed');
    await (await harness.editor.property('Height sizing')).waitForValue('hug');
    const semanticScaleAfter = await exactBounds(harness, 'AL Plain Frame');
    const semanticScaleChildAfter = await exactBounds(
      harness,
      'AL Loose Three',
    );
    expect(semanticScaleAfter.width).toBeCloseTo(
      semanticScaleBefore.width / 2,
      3,
    );
    expect(semanticScaleAfter.height).toBeCloseTo(
      semanticScaleBefore.height / 2,
      3,
    );
    expect(semanticScaleChildAfter.width).toBeCloseTo(
      semanticScaleChildBefore.width / 2,
      3,
    );
    expect(semanticScaleChildAfter.height).toBeCloseTo(
      semanticScaleChildBefore.height / 2,
      3,
    );

    // Scale writes the frame's box, its authored lengths and the subtree in
    // ONE step, so one undo has to take all of it back — a gesture that left
    // half of itself behind would be the same defect as not scaling the
    // lengths at all, only harder to see. Asked BEFORE the reload, because
    // history is session-local and there is nothing to undo after one.
    await evidence('AL-PROBE-059', async () => {
      await harness.input.keyboard.press('Meta+z');
      await (await harness.editor.property('Gap')).waitForValue('60');
      await waitForUniformPadding(harness, '10');
      await (await harness.editor.property('Row gap')).waitForValue('60');
      await waitForExactBounds(harness, 'AL Plain Frame', semanticScaleBefore);
      expect(await exactBounds(harness, 'AL Loose Three')).toEqual(
        semanticScaleChildBefore,
      );
      await (
        await harness.editor.property('Height sizing')
      ).waitForValue('hug');
    });
    await harness.input.keyboard.press('Meta+Shift+z');
    await (await harness.editor.property('Gap')).waitForValue('30');
    await waitForExactBounds(harness, 'AL Plain Frame', semanticScaleAfter);

    await reloadAt100Percent(harness);
    await selectPath(harness, ['AL Plain Frame']);
    await evidence('FIG-OBS-067', async () => {
      await (await harness.editor.property('Gap')).waitForValue('30');
      await waitForUniformPadding(harness, '5');
      await (await harness.editor.property('Row gap')).waitForValue('30');
      const reloadedFrame = await exactBounds(harness, 'AL Plain Frame');
      const reloadedChild = await exactBounds(harness, 'AL Loose Three');
      expect(reloadedFrame).toMatchObject({
        width: semanticScaleAfter.width,
        height: semanticScaleAfter.height,
      });
      expect(reloadedChild).toMatchObject({
        width: semanticScaleChildAfter.width,
        height: semanticScaleChildAfter.height,
      });
      expect(reloadedChild.x - reloadedFrame.x).toBeCloseTo(5, 3);
      expect(reloadedChild.y - reloadedFrame.y).toBeCloseTo(5, 3);
      await (
        await harness.editor.property('Height sizing')
      ).waitForValue('hug');
      // Still linked: the row gap follows a new column gap.
      await (await harness.editor.property('Gap')).setNumber(40);
      await (await harness.editor.property('Row gap')).waitForValue('40');
      await harness.input.keyboard.press('Meta+z');
      await (await harness.editor.property('Row gap')).waitForValue('30');
    });
  });

  it(title('F6'), async () => {
    const harness = await prepare();
    const textModes = [
      ['AL Text Auto Width', 'auto-width'],
      ['AL Text Auto Height', 'auto-height'],
      ['AL Text Fixed', 'fixed'],
    ] as const;
    const textSizes = await Promise.all(
      textModes.map(async ([name]) =>
        (await harness.editor.node(name)).localSize(),
      ),
    );
    await selectPath(harness, ['AL Text Parent']);
    await harness.input.keyboard.press('Alt+Shift+a');
    await harness.input.keyboard.press('Shift+a');
    for (const [index, [name, mode]] of textModes.entries()) {
      await selectPath(harness, ['AL Text Parent', name]);
      await showAdvancedTextOptions(harness);
      await (await harness.editor.property('Text resize')).waitForValue(mode);
      expect(await (await harness.editor.node(name)).localSize()).toEqual(
        textSizes[index],
      );
    }
    const autoWidthBefore = await exactBounds(harness, 'AL Text Auto Width');
    await selectPath(harness, ['AL Text Parent', 'AL Text Auto Width']);
    await harness.input.keyboard.press('Enter');
    await harness.editor.text.waitForActive();
    await harness.editor.text.selectAll();
    await harness.editor.text.type('Auto width expands deterministically');
    await harness.editor.text.waitForContent(
      'Auto width expands deterministically',
    );
    await harness.input.keyboard.press('Escape');
    await harness.editor.text.waitForInactive();
    const autoWidthAfter = await exactBounds(harness, 'AL Text Auto Width');
    expect(autoWidthAfter.width).toBeGreaterThan(autoWidthBefore.width);
    expect(autoWidthAfter.height).toBe(autoWidthBefore.height);
    await evidence('AL-E2E-TEXT-002', async () => {
      expect(autoWidthAfter.width).toBeGreaterThan(autoWidthBefore.width);
      expect(autoWidthAfter.height).toBe(autoWidthBefore.height);
    });

    const autoHeightBefore = await exactBounds(harness, 'AL Text Auto Height');
    const textParentBefore = await exactBounds(harness, 'AL Text Parent');
    await selectPath(harness, ['AL Text Parent', 'AL Text Auto Height']);
    await harness.input.keyboard.press('Enter');
    await harness.editor.text.waitForActive();
    await harness.editor.text.selectAll();
    await harness.editor.text.deleteSelection();
    await harness.editor.text.waitForContent('');
    expect(await exactBounds(harness, 'AL Text Auto Height')).toMatchObject({
      width: autoHeightBefore.width,
    });
    const corpus = ' \nRTL שלום 👩‍👩‍👧‍👦 e\u0301\nlong-unbroken-token-without-breaks';
    await harness.editor.text.type(' ');
    await harness.input.keyboard.press('Enter');
    await harness.editor.text.waitForContent(' \n');
    await harness.editor.text.type('RTL שלום 👩‍👩‍👧‍👦 e\u0301');
    await harness.input.keyboard.press('Enter');
    await harness.editor.text.waitForContent(' \nRTL שלום 👩‍👩‍👧‍👦 e\u0301\n');
    await harness.editor.text.type('long-unbroken-token-without-breaks');
    await harness.editor.text.waitForContent(corpus);
    await harness.input.keyboard.press('Escape');
    await harness.editor.text.waitForInactive();
    const autoHeightAfter = await exactBounds(harness, 'AL Text Auto Height');
    expect(autoHeightAfter.width).toBe(autoHeightBefore.width);
    expect(autoHeightAfter.height).toBeGreaterThan(autoHeightBefore.height);
    expect(
      (await exactBounds(harness, 'AL Text Parent')).height,
    ).toBeGreaterThan(textParentBefore.height);
    await evidence('FIG-OBS-051', async () => {
      expect(autoHeightAfter.width).toBe(autoHeightBefore.width);
      expect(autoHeightAfter.height).toBeGreaterThan(autoHeightBefore.height);
      await harness.editor.text.waitForInactive();
    });
    await evidence('AL-E2E-TEXT-001', async () => {
      expect(
        (await exactBounds(harness, 'AL Text Parent')).height,
      ).toBeGreaterThan(textParentBefore.height);
    });
    await evidence('AL-E2E-TEXT-006', async () => {
      expect(autoHeightAfter.height).toBeGreaterThan(autoHeightBefore.height);
    });
    await evidence('AL-PROBE-044', async () => {
      expect(autoHeightAfter.height).toBeGreaterThan(autoHeightBefore.height);
    });

    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    await selectPath(harness, ['AL Text Parent']);
    await (await harness.editor.property('Width')).setNumber(300);
    const fillWide = await exactBounds(harness, 'AL Text Auto Height');
    await (await harness.editor.property('Width')).setNumber(150);
    const fillMedium = await exactBounds(harness, 'AL Text Auto Height');
    await (await harness.editor.property('Width')).setNumber(100);
    const fillNarrow = await exactBounds(harness, 'AL Text Auto Height');
    expect(fillMedium.height).toBeGreaterThan(fillWide.height);
    expect(fillNarrow.height).toBeGreaterThan(fillMedium.height);
    await evidence('FIG-OBS-050', async () => {
      expect(fillWide.width).toBeGreaterThan(fillMedium.width);
      expect(fillMedium.width).toBeGreaterThan(fillNarrow.width);
      expect(fillNarrow.height).toBeGreaterThan(fillWide.height);
    });
    await evidence('AL-E2E-TEXT-005', async () => {
      expect(
        (await exactBounds(harness, 'AL Text Parent')).height,
      ).toBeGreaterThan(textParentBefore.height);
    });

    await selectPath(harness, ['AL Text Parent', 'AL Text Auto Height']);
    await showAdvancedTextOptions(harness);
    await scrollInspector(harness, 700);
    await (
      await harness.editor.property('Truncate text: Truncate with ellipsis')
    ).click();
    const maxLines = await harness.editor.property('Max lines');
    await maxLines.setNumber(1);
    await maxLines.waitForValue('1');
    const oneLine = await exactBounds(harness, 'AL Text Auto Height');
    expect(oneLine.height).toBeLessThan(autoHeightAfter.height);
    const textResize = await harness.editor.property('Text resize');
    await chooseTextResizeOption(textResize, 'Fixed size');
    await textResize.waitForValue('fixed');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Max lines',
    );
    await chooseTextResizeOption(textResize, 'Auto height');
    await textResize.waitForValue('auto-height');
    await (await harness.editor.property('Max lines')).waitForValue('1');
    expect(await exactBounds(harness, 'AL Text Auto Height')).toEqual(oneLine);
    await evidence('FIG-OBS-052', async () => {
      await (await harness.editor.property('Max lines')).waitForValue('1');
      expect(await exactBounds(harness, 'AL Text Auto Height')).toEqual(
        oneLine,
      );
    });
    await evidence('AL-PROBE-043', async () => {
      expect(oneLine.height).toBeLessThan(autoHeightAfter.height);
    });

    await selectPath(harness, ['AL Text Parent', 'AL Text Fixed']);
    const fixedBefore = await exactBounds(harness, 'AL Text Fixed');
    await showAdvancedTextOptions(harness);
    await scrollInspector(harness, 700);
    await (await harness.editor.property('Text resize')).waitForValue('fixed');
    await (
      await harness.editor.property('Truncate text: Truncate with ellipsis')
    ).click();
    await harness.input.keyboard.press('Enter');
    await harness.editor.text.waitForActive();
    await harness.editor.text.selectAll();
    await harness.editor.text.type(
      'A fixed text box uses its authored border box, never its ink bounds.',
    );
    await harness.input.keyboard.press('Escape');
    await harness.editor.text.waitForInactive();
    expect(await exactBounds(harness, 'AL Text Fixed')).toEqual(fixedBefore);
    await evidence('AL-E2E-TEXT-003', async () => {
      expect(await exactBounds(harness, 'AL Text Fixed')).toEqual(fixedBefore);
    });
    await evidence('AL-PROBE-042', async () => {
      expect(autoWidthAfter.width).toBeGreaterThan(autoWidthBefore.width);
      expect(oneLine.height).toBeLessThan(autoHeightAfter.height);
      expect(await exactBounds(harness, 'AL Text Fixed')).toEqual(fixedBefore);
    });

    // Reparent the measured text through Layers into a third nested Hug level.
    // All three layout owners settle from the same public ownership change.
    await selectPath(harness, ['AL Text Parent', 'AL Text Auto Height']);
    await showAdvancedTextOptions(harness);
    await scrollInspector(harness, 700);
    await (
      await harness.editor.property('Truncate text: No truncation')
    ).click();
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Max lines',
    );
    await (await harness.editor.property('Width sizing')).chooseOption('Fixed');
    expect(
      (await exactBounds(harness, 'AL Text Auto Height')).height,
    ).toBeGreaterThan(oneLine.height);
    const outerBefore = await exactBounds(harness, 'AL Nested Outer');
    const innerBefore = await exactBounds(harness, 'AL Nested Inner');
    const deepBefore = await exactBounds(harness, 'AL Nested Deep');
    await harness.editor.dragLayerPath(
      ['AL Text Parent', 'AL Text Auto Height'],
      ['AL Nested Outer', 'AL Nested Inner', 'AL Nested Deep'],
      'inside',
    );
    expect(
      (await exactBounds(harness, 'AL Nested Deep')).height,
    ).toBeGreaterThan(deepBefore.height);
    expect(
      (await exactBounds(harness, 'AL Nested Inner')).height,
    ).toBeGreaterThan(innerBefore.height);
    expect(
      (await exactBounds(harness, 'AL Nested Outer')).height,
    ).toBeGreaterThan(outerBefore.height);
    await evidence('FIG-OBS-058', async () => {
      expect(
        (await exactBounds(harness, 'AL Nested Deep')).height,
      ).toBeGreaterThan(deepBefore.height);
      expect(
        (await exactBounds(harness, 'AL Nested Outer')).height,
      ).toBeGreaterThan(outerBefore.height);
    });
    await evidence('AL-E2E-NEST-001', async () => {
      expect(
        (await exactBounds(harness, 'AL Nested Inner')).height,
      ).toBeGreaterThan(innerBefore.height);
    });
    const outerAfterReparent = await exactBounds(harness, 'AL Nested Outer');
    const innerAfterReparent = await exactBounds(harness, 'AL Nested Inner');
    await selectPath(harness, [
      'AL Nested Outer',
      'AL Nested Inner',
      'AL Nested Deep',
    ]);
    await setUniformPadding(harness, 20);
    expect(
      (await exactBounds(harness, 'AL Nested Inner')).height,
    ).toBeGreaterThan(innerAfterReparent.height);
    expect(
      (await exactBounds(harness, 'AL Nested Outer')).height,
    ).toBeGreaterThan(outerAfterReparent.height);
    await evidence('AL-E2E-NEST-002', async () => {
      expect(
        (await exactBounds(harness, 'AL Nested Outer')).height,
      ).toBeGreaterThan(outerAfterReparent.height);
    });
    // Padding is edited per axis, so it undoes in two steps. A press made
    // while history is still settling is dropped, so each step is awaited.
    const outerPadded = await exactBounds(harness, 'AL Nested Outer');
    await harness.input.keyboard.press('Meta+z');
    await waitForExactBounds(harness, 'AL Nested Outer', {
      ...outerPadded,
      height: outerAfterReparent.height,
    });
    await harness.input.keyboard.press('Meta+z');
    await waitForExactBounds(harness, 'AL Nested Outer', outerAfterReparent);
    await harness.input.keyboard.press('Meta+z');
    await waitForExactBounds(harness, 'AL Nested Outer', outerBefore);
    await harness.input.keyboard.press('Meta+Shift+z');
    await reloadAt100Percent(harness);
    expect(
      (await exactBounds(harness, 'AL Nested Outer')).height,
    ).toBeGreaterThan(outerBefore.height);

    await harness.editor.dragLayerPath(
      ['AL Text Parent', 'AL Text Auto Width'],
      ['AL Horizontal', 'AL H A'],
      'before',
    );
    await harness.editor.dragLayerPath(
      ['AL Text Parent', 'AL Text Fixed'],
      ['AL Horizontal', 'AL H A'],
      'before',
    );
    await selectPath(harness, ['AL Horizontal', 'AL Text Auto Width']);
    await (await harness.editor.property('Size')).setNumber(12);
    await selectPath(harness, ['AL Horizontal', 'AL Text Fixed']);
    await (await harness.editor.property('Size')).setNumber(24);
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Center Left alignment')).click();
    await evidence('AL-PROBE-034', async () => {
      expect((await exactBounds(harness, 'AL Text Fixed')).height).toBeCloseTo(
        fixedBefore.height,
        3,
      );
    });
  });

  it(title('F7'), async () => {
    const harness = await prepare();

    // Host policy is exercised through real structural controls: Group is
    // converted to Frame, while Component Set and Component retain identity.
    await harness.editor.selectLayerPath(['AL Loose Two']);
    await harness.editor.addLayerPathToSelection(['AL Loose Three']);
    await harness.editor.waitForSelectedNames([
      'AL Loose Two',
      'AL Loose Three',
    ]);
    await harness.input.keyboard.press('Meta+g');
    await harness.editor.renameSelectedLayer('AL Host Group');
    const groupBeforeLayout = await exactBounds(harness, 'AL Host Group');
    await harness.input.keyboard.press('Shift+a');
    expect(await exactBounds(harness, 'AL Host Group')).toEqual(
      groupBeforeLayout,
    );
    await (await harness.editor.property('Gap')).waitForValue('20');
    await harness.input.keyboard.press('Meta+z');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Gap',
    );
    await harness.input.keyboard.press('Meta+Shift+z');
    await (await harness.editor.property('Gap')).waitForValue('20');

    await selectPath(harness, ['AL Ordinary Parent', 'AL Component Child']);
    const setBeforeLayout = await exactBounds(harness, 'AL Component Child');
    await harness.input.keyboard.press('Shift+a');
    expect(await exactBounds(harness, 'AL Component Child')).toEqual(
      setBeforeLayout,
    );
    await (await harness.editor.property('Gap')).waitForValue('10');
    await harness.input.keyboard.press('Meta+z');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Gap',
    );
    await harness.input.keyboard.press('Meta+Shift+z');
    await (await harness.editor.property('Gap')).waitForValue('10');
    const setAfterLayout = await exactBounds(harness, 'AL Component Child');

    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Component Child',
      'AL Component Main',
    ]);
    const mainBeforeToggle = await exactBounds(harness, 'AL Component Main');
    await harness.input.keyboard.press('Alt+Shift+a');
    expect(await exactBounds(harness, 'AL Component Main')).toEqual(
      mainBeforeToggle,
    );
    await harness.input.keyboard.press('Shift+a');
    await (await harness.editor.property('Gap')).waitForValue('10');
    const setAfterVariantReflow = await exactBounds(
      harness,
      'AL Component Child',
    );
    const mainAfterReenable = await exactBounds(harness, 'AL Component Main');
    await evidence('FIG-OBS-065', async () => {
      expect(await exactBounds(harness, 'AL Host Group')).toEqual(
        groupBeforeLayout,
      );
      expect(setAfterVariantReflow).toEqual(mainAfterReenable);
      expect(setAfterVariantReflow.width).toBeLessThan(setAfterLayout.width);
      expect(setAfterVariantReflow.height).toBeLessThan(setAfterLayout.height);
      expect(mainAfterReenable.x).toBe(mainBeforeToggle.x);
      expect(mainAfterReenable.y).toBe(mainBeforeToggle.y);
    });
    await evidence('AL-E2E-CREATE-010', async () => {
      await (await harness.editor.property('Gap')).waitForValue('10');
    });
    await evidence('AL-PROBE-099', async () => {
      expect(await exactBounds(harness, 'AL Host Group')).toEqual(
        groupBeforeLayout,
      );
    });

    const component = await exactBounds(harness, 'AL Component Child');
    const instance = await exactBounds(harness, 'AL Instance Child');
    expect(component.x).toBeLessThan(instance.x);

    await selectPath(harness, ['AL Ordinary Parent', 'AL Component Child']);
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    await (await harness.editor.property('Width sizing')).waitForValue('fill');
    const componentFilled = await exactBounds(harness, 'AL Component Child');
    const instanceAfterFill = await exactBounds(harness, 'AL Instance Child');
    expect(componentFilled).toMatchObject({
      width: 390 - 20 - 10 - instance.width,
      height: 100,
    });
    await evidence('AL-PROBE-058', async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fill');
      expect(instanceAfterFill).toMatchObject({
        width: instance.width,
        height: instance.height,
      });
      expect(instanceAfterFill.x).toBeGreaterThan(instance.x);
    });

    // Keep the source and destination visible at the same time. The layer
    // panel does not auto-scroll during a drag yet, so expanded branches that
    // are unrelated to this move would otherwise put the destination outside
    // the pointer viewport and turn the gesture into a no-op.
    await selectPath(harness, ['AL Host Group']);
    await harness.input.keyboard.press('ArrowLeft');
    await selectPath(harness, ['AL Text Parent']);
    await harness.input.keyboard.press('ArrowLeft');
    await selectPath(harness, ['AL Ordinary Parent', 'AL Component Child']);
    await harness.input.keyboard.press('ArrowLeft');
    await harness.editor.dragLayerPath(
      ['AL Ordinary Parent', 'AL Component Child'],
      ['AL Vertical'],
      'inside',
    );
    await selectPath(harness, ['AL Vertical', 'AL Component Child']);
    const componentInVertical = await waitUntilValue(
      async () =>
        observedValue(await exactBounds(harness, 'AL Component Child')),
      (current) =>
        Math.abs(current.width - 80) <= 0.01 &&
        Math.abs(current.height - 100) <= 0.01,
      {
        description:
          'reparented component to settle to its vertical auto-layout size',
      },
    );
    expect(componentInVertical.width).toBeCloseTo(80, 2);
    expect(componentInVertical.height).toBeCloseTo(100, 2);
    await harness.input.keyboard.press('Meta+z');
    await selectPath(harness, ['AL Ordinary Parent', 'AL Component Child']);
    expect(await exactBounds(harness, 'AL Component Child')).toEqual(
      componentFilled,
    );
    await (await harness.editor.property('Toggle absolute position')).click();
    expect((await exactBounds(harness, 'AL Instance Child')).x).toBe(
      component.x,
    );
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL Instance Child')).toEqual(
      instanceAfterFill,
    );
    await selectPath(harness, ['AL Ordinary Parent', 'AL Instance Child']);
    const directInstanceSelection = await harness.editor.selectionSnapshot();
    await harness.input.keyboard.press('Meta+d');
    await harness.editor.waitForSelectionChange(directInstanceSelection);
    await harness.editor.renameSelectedLayer('AL Instance Child Copy');
    expect(await exactBounds(harness, 'AL Instance Child Copy')).toMatchObject({
      width: instanceAfterFill.width,
      height: instanceAfterFill.height,
    });
    await harness.editor.dragLayerPath(
      ['AL Ordinary Parent', 'AL Instance Child'],
      ['AL Ordinary Parent', 'AL Component Child'],
      'before',
    );
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Ordinary Parent', 'AL Instance Child'],
        ['AL Ordinary Parent', 'AL Component Child'],
        ['AL Ordinary Parent', 'AL Instance Child Copy'],
      ]),
    ).toEqual([
      'AL Instance Child Copy',
      'AL Instance Child',
      'AL Component Child',
    ]);

    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Component Child',
      'AL Component Main',
    ]);
    await (await harness.editor.property('Gap')).setNumber(24);
    await (await harness.editor.property('Gap')).waitForValue('24');

    await selectPath(harness, ['AL Ordinary Parent', 'AL Instance Child']);
    await (await harness.editor.property('Gap')).waitForValue('24');
    await evidence('AL-E2E-COMP-001', async () => {
      await (await harness.editor.property('Gap')).waitForValue('24');
    });
    await (
      await harness.editor.node('AL Instance Child')
    ).click({
      at: { x: 0.72, y: 0.5 },
      whileHolding: ['Alt'],
    });
    await (await harness.editor.property('Gap')).waitForValue('10.00');
    await (await harness.editor.property('Gap')).setNumber(31);
    await (await harness.editor.property('Per-side padding')).click();
    await (await harness.editor.property('Padding left')).setNumber(16);
    await (await harness.editor.property('Gap')).waitForValue('31.00');
    await (await harness.editor.property('Padding left')).waitForValue('16');
    expect(
      await (await harness.editor.property('Horizontal layout')).enabled(),
    ).toBe(false);
    await harness.input.keyboard.press('Shift+a');
    await (await harness.editor.property('Gap')).waitForValue('31.00');
    await (await harness.editor.property('Padding left')).waitForValue('16');

    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Component Child',
      'AL Component Main',
      'AL Component Nested',
    ]);
    await (await harness.editor.property('Gap')).waitForValue('10');
    await (await harness.editor.property('Padding left')).waitForValue('10');

    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Instance Child',
      'AL Component Label',
    ]);
    const instanceOrder = await harness.editor.layerTreeOrder([
      ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Label'],
      ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Nested'],
    ]);
    await harness.input.keyboard.press('Backspace');
    await selectPath(harness, ['AL Ordinary Parent', 'AL Instance Child']);
    await (
      await harness.editor.node('AL Instance Child')
    ).click({ at: { x: 0.72, y: 0.5 }, whileHolding: ['Alt'] });
    await (await harness.editor.property('Gap')).waitForValue('31.00');
    await harness.editor.dragLayerPath(
      ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Nested'],
      ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Label'],
      'before',
    );
    expect(
      await harness.editor.layerTreeOrder([
        ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Label'],
        ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Nested'],
      ]),
    ).toEqual(instanceOrder);
    await evidence('AL-E2E-COMP-004', async () => {
      await (await harness.editor.property('Gap')).waitForValue('31.00');
      expect(
        await harness.editor.layerTreeOrder([
          ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Label'],
          ['AL Ordinary Parent', 'AL Instance Child', 'AL Component Nested'],
        ]),
      ).toEqual(instanceOrder);
    });
    await evidence('AL-PROBE-046', async () => {
      await (await harness.editor.property('Gap')).waitForValue('31.00');
    });

    // Boolean component membership is authored on the set, bound to a direct
    // flow child on the main, and overridden from the instance. A Hug main
    // makes the participation change observable as exact instance geometry.
    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Component Child',
      'AL Component Main',
    ]);
    await (await harness.editor.property('Width sizing')).waitForValue('hug');
    await selectPath(harness, ['AL Ordinary Parent', 'AL Component Child']);
    await addToComponentThroughInspector(harness, 'Boolean property');
    await (
      await harness.editor.property('Property 1 name')
    ).setValue('Show label');
    await (
      await harness.editor.property('Show label name')
    ).waitForValue('Show label');
    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Component Child',
      'AL Component Main',
      'AL Component Label',
    ]);
    await (
      await harness.editor.property('Apply boolean property')
    ).chooseOption('Show label');
    await selectPath(harness, ['AL Ordinary Parent', 'AL Instance Child']);
    const instanceWithLabel = await exactBounds(harness, 'AL Instance Child');
    await (await harness.editor.property('Show label')).click();
    const instanceWithoutLabel = await exactBounds(
      harness,
      'AL Instance Child',
    );
    expect(instanceWithoutLabel.width).toBeLessThan(instanceWithLabel.width);
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL Instance Child')).toEqual(
      instanceWithLabel,
    );
    await harness.input.keyboard.press('Meta+Shift+z');
    expect(await exactBounds(harness, 'AL Instance Child')).toEqual(
      instanceWithoutLabel,
    );
    await (await harness.editor.property('Show label')).click();
    expect(await exactBounds(harness, 'AL Instance Child')).toEqual(
      instanceWithLabel,
    );
    await evidence('AL-E2E-COMP-003', async () => {
      expect(await exactBounds(harness, 'AL Instance Child')).toEqual(
        instanceWithLabel,
      );
      await (await harness.editor.property('Show label')).waitForValue('true');
    });

    await checkConcreteInstanceWrapper(harness);

    await selectPath(harness, ['AL Ordinary Parent', 'AL Instance Child']);
    const beforeDetach = await exactBounds(harness, 'AL Instance Child');
    const parentBeforeDetach = await exactBounds(harness, 'AL Ordinary Parent');
    const instanceOptions = await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Instance options',
    );
    await harness.input.clickControl(instanceOptions);
    await harness.editor.contextMenu.select(['Detach instance']);
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Instance options',
    );
    await waitForExactBounds(harness, 'AL Instance Child', beforeDetach);
    await evidence('AL-E2E-COMP-002', async () => {
      expect(await exactBounds(harness, 'AL Instance Child')).toEqual(
        beforeDetach,
      );
    });
    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Instance Child',
      'AL Component Nested 1',
    ]);
    await harness.editor.renameSelectedLayer('AL Detached Nested');
    await (await harness.editor.property('Gap')).waitForValue('31');
    await harness.input.keyboard.press('Alt+Shift+a');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Gap',
    );
    await harness.input.keyboard.press('Meta+z');
    await (await harness.editor.property('Gap')).waitForValue('31');
    await harness.input.keyboard.press('Meta+Shift+z');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Gap',
    );
    await harness.input.keyboard.press('Meta+z');
    await (await harness.editor.property('Gap')).waitForValue('31');
    const detachedNested = await exactBounds(harness, 'AL Detached Nested');
    await harness.editor.selectTool('rectangle');
    await harness.editor.dragCanvas(
      { x: detachedNested.x + 12, y: detachedNested.y + 12 },
      { x: detachedNested.x + 32, y: detachedNested.y + 32 },
    );
    await harness.editor.renameSelectedLayer('AL Detached Added');
    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Instance Child',
      'AL Detached Nested',
      'AL Detached Added',
    ]);
    await reloadAt100Percent(harness);
    await selectPath(harness, [
      'AL Ordinary Parent',
      'AL Instance Child',
      'AL Detached Nested',
    ]);
    await (await harness.editor.property('Gap')).waitForValue('31');
    const afterReload = await exactBounds(harness, 'AL Instance Child');
    const parentAfterReload = await exactBounds(harness, 'AL Ordinary Parent');
    expect(afterReload).toMatchObject({
      width: beforeDetach.width,
      height: beforeDetach.height,
    });
    expect(afterReload.x - parentAfterReload.x).toBeCloseTo(
      beforeDetach.x - parentBeforeDetach.x,
      4,
    );
    expect(afterReload.y - parentAfterReload.y).toBeCloseTo(
      beforeDetach.y - parentBeforeDetach.y,
      4,
    );
    await evidence('AL-PROBE-094', async () => {
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Instance options',
      );
      await (await harness.editor.property('Gap')).waitForValue('31');
    });
  });

  it(title('F8'), async () => {
    const harness = createHarness();
    await prepareTokensLibrary(harness);
    await createTokenSet(harness, 'Layout constraints normal');
    for (const token of [
      { type: 'dimension', path: 'layout.minimum', value: '40' },
      { type: 'dimension', path: 'layout.maximum', value: '100' },
      { type: 'spacing', path: 'layout.padding', value: '10' },
      { type: 'strokeWidth', path: 'layout.stroke', value: '2' },
    ] as const) {
      await authorToken(harness, token);
    }
    await createTokenSet(harness, 'Layout constraints conflict');
    for (const token of [
      { type: 'dimension', path: 'layout.minimum', value: '120' },
      { type: 'dimension', path: 'layout.maximum', value: '80' },
      { type: 'spacing', path: 'layout.padding', value: '60' },
      { type: 'strokeWidth', path: 'layout.stroke', value: '20' },
    ] as const) {
      await authorToken(harness, token);
    }

    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await applyTokenFromMenu(harness, 'spacing.lg', ['Gap']);
    await waitForTokenBinding(harness, 'Gap', 'spacing.lg');
    await (await harness.editor.property('Gap')).waitForValue('36');
    await applySpacingTokenToAllPaddings(harness, 'spacing.lg');
    await (await harness.editor.property('Per-side padding')).click();
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      const field = `Padding ${edge}`;
      await waitForTokenBinding(harness, field, 'spacing.lg');
      await (await harness.editor.property(field)).waitForValue('36');
    }
    await (await harness.editor.property('Wrap')).click();
    await (await harness.editor.property('Row gap')).setNumber(8);
    await applyTokenFromMenu(harness, 'spacing.lg', ['Row gap']);
    await (await harness.editor.property('Row gap')).waitForValue('36');

    const dimension = libraryTokenOfType('dimension').path;
    await selectNode(harness, [
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    await (await harness.editor.property('Toggle size limits')).click();
    await applyTokenFromMenu(harness, dimension, ['Sizing', 'Width']);
    await applyTokenFromMenu(harness, dimension, ['Sizing', 'Height']);
    await applyTokenFromMenu(harness, dimension, ['Minimum Width']);
    await applyTokenFromMenu(harness, dimension, ['Maximum Width']);
    await applyTokenFromMenu(harness, dimension, ['Minimum Height']);
    await applyTokenFromMenu(harness, dimension, ['Maximum Height']);
    await waitForTokenBinding(harness, 'Width', dimension);
    await (await harness.editor.property('Width')).waitForValue('48');
    await waitForTokenBinding(harness, 'Height', dimension);
    await (await harness.editor.property('Height')).waitForValue('48');
    for (const field of [
      'Min width',
      'Max width',
      'Min height',
      'Max height',
    ]) {
      await waitForTokenBinding(harness, field, dimension);
      await (await harness.editor.property(field)).waitForValue('48');
    }
    await evidence('AL-E2E-TOKEN-001', async () => {
      await waitForTokenBinding(harness, 'Width', dimension);
      await waitForTokenBinding(harness, 'Height', dimension);
      await waitForTokenBinding(harness, 'Min width', dimension);
      await waitForTokenBinding(harness, 'Max height', dimension);
    });

    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await (await harness.editor.property('Per-side padding')).click();
    const spacingForm = await openTokenForm(harness, 'spacing.lg');
    await (await spacingForm.property('Value')).typeValue('44');
    await saveTokenForm(spacingForm);
    await (await harness.editor.property('Gap')).waitForValue('44');
    await (await harness.editor.property('Row gap')).waitForValue('44');
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      await (
        await harness.editor.property(`Padding ${edge}`)
      ).waitForValue('44');
    }

    // A material included stroke is another bound layout inset. Its Token
    // changes the exact child origin without changing the frame's Fixed box.
    const tokenFrameBeforeStroke = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoFrame,
    );
    const tokenBWithoutBoundStroke = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    const tokenFrameStrokes = harness.editor.appearance('stroke');
    await tokenFrameStrokes.add();
    await tokenFrameStrokes.waitForCount(1);
    await (
      await tokenFrameStrokes.item(1).control('position')
    ).chooseOption('Inside');
    const tokenBWithDefaultStroke = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    expect(tokenBWithDefaultStroke.x).toBeGreaterThan(
      tokenBWithoutBoundStroke.x,
    );
    const strokeWidth = libraryTokenOfType('strokeWidth').path;
    await applyTokenFromMenu(harness, strokeWidth, ['Stroke Width']);
    await waitForTokenBinding(harness, 'Stroke 1 width', strokeWidth);
    await (await harness.editor.property('Stroke 1 width')).waitForValue('12');
    const tokenAWithBoundStroke = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemA,
    );
    const tokenBWithBoundStroke = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    expect(tokenBWithBoundStroke.x).toBe(tokenAWithBoundStroke.x);
    expect(tokenBWithBoundStroke.y).toBeGreaterThan(tokenBWithDefaultStroke.y);
    expect(await exactBounds(harness, TOKENS_FIXTURE.autoFrame)).toEqual(
      tokenFrameBeforeStroke,
    );

    // Text metrics travel through the same dependency path. Reparenting a real
    // Auto-width text layer into the flow gives the size Token a downstream
    // sibling-position oracle instead of checking only the inspector value.
    await (await harness.editor.node(TOKENS_FIXTURE.text)).click();
    await harness.editor.waitForSelectedNames([TOKENS_FIXTURE.text]);
    await showAdvancedTextOptions(harness);
    await (
      await harness.editor.property('Text resize')
    ).chooseOption('Auto width');
    await harness.editor.dragLayerPath(
      [TOKENS_FIXTURE.text],
      [TOKENS_FIXTURE.autoFrame, TOKENS_FIXTURE.autoItemB],
      'after',
    );
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame, TOKENS_FIXTURE.text]);
    const bBeforeTextMetric = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    const fontSize = libraryTokenOfType('fontSize').path;
    await applyToken(harness, fontSize);
    await waitForTokenBinding(harness, 'Size', fontSize);
    await (await harness.editor.property('Size')).waitForValue('44');
    const bAfterTextMetric = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    expect(bAfterTextMetric.x).toBe(bBeforeTextMetric.x);
    expect(bAfterTextMetric.y).toBeGreaterThan(bBeforeTextMetric.y);

    // Visibility is a first-class boolean binding. Changing its Token removes
    // one child from flow atomically; unbinding freezes the resolved false
    // scalar, and the ordinary Layers visibility action then restores flow.
    const visibility = libraryTokenOfType('boolean').path;
    const aBeforeVisibility = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemA,
    );
    const bBeforeVisibility = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    await selectNode(harness, [
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    await applyToken(harness, visibility);
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    const visibilityForm = await openTokenForm(harness, visibility);
    await (await visibilityForm.property('Value')).chooseOption('false');
    await saveTokenForm(visibilityForm);
    const bAfterVisibility = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemB,
    );
    expect(bAfterVisibility.x).toBe(bBeforeVisibility.x);
    expect(bAfterVisibility.y).toBe(
      bBeforeVisibility.y - aBeforeVisibility.height - 44,
    );
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      `Show layer ${TOKENS_FIXTURE.autoItemA}`,
    );
    await evidence('AL-E2E-TOKEN-003', async () => {
      expect(await exactBounds(harness, TOKENS_FIXTURE.autoItemB)).toEqual(
        bAfterVisibility,
      );
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        `Show layer ${TOKENS_FIXTURE.autoItemA}`,
      );
    });
    await evidence('AL-PROBE-076', async () => {
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        `Show layer ${TOKENS_FIXTURE.autoItemA}`,
      );
    });
    // Hidden layers remain selectable from Layers, but intentionally do not
    // appear in the canvas-selection projection used by `selectNode`.
    await harness.editor.selectLayerPath([
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    // A click on an applied pill never takes it off — its ✕ does.
    await unbindToken(harness, visibility);
    await harness.input.clickControl(
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        `Show layer ${TOKENS_FIXTURE.autoItemA}`,
      ),
    );
    expect(await exactBounds(harness, TOKENS_FIXTURE.autoItemB)).toEqual(
      bBeforeVisibility,
    );

    // Component ownership and instance locality use the same public Token
    // route. The main owns the binding metadata while both instances inherit
    // its resolved value; a manual scalar edit creates an override only on A.
    await selectNode(harness, [
      TOKENS_FIXTURE.componentSet,
      TOKENS_FIXTURE.componentVariant,
    ]);
    await applyTokenFromMenu(harness, 'spacing.lg', ['Gap']);
    await waitForTokenBinding(harness, 'Gap', 'spacing.lg');
    await (await harness.editor.property('Gap')).waitForValue('44');
    await selectNode(harness, [TOKENS_FIXTURE.instanceA]);
    await waitForTokenBinding(harness, 'Gap', UNBOUND);
    await (await harness.editor.property('Gap')).waitForValue('44');
    await (await harness.editor.property('Gap')).setNumber(11);
    await waitForTokenBinding(harness, 'Gap', UNBOUND);
    await selectNode(harness, [
      TOKENS_FIXTURE.componentSet,
      TOKENS_FIXTURE.componentVariant,
    ]);
    await waitForTokenBinding(harness, 'Gap', 'spacing.lg');
    await (await harness.editor.property('Gap')).waitForValue('44');
    await selectNode(harness, [TOKENS_FIXTURE.instanceB]);
    await waitForTokenBinding(harness, 'Gap', UNBOUND);
    await (await harness.editor.property('Gap')).waitForValue('44');
    const componentTokenForm = await openTokenForm(harness, 'spacing.lg');
    await (await componentTokenForm.property('Value')).typeValue('46');
    await saveTokenForm(componentTokenForm);
    await (await harness.editor.property('Gap')).waitForValue('46');
    await reloadAt100Percent(harness);
    await selectNode(harness, [TOKENS_FIXTURE.instanceB]);
    await (await harness.editor.property('Gap')).waitForValue('46');
    await evidence('AL-PROBE-064', async () => {
      await waitForTokenBinding(harness, 'Gap', UNBOUND);
      await (await harness.editor.property('Gap')).waitForValue('46');
    });
    await selectNode(harness, [TOKENS_FIXTURE.instanceA]);
    await waitForTokenBinding(harness, 'Gap', UNBOUND);
    await (await harness.editor.property('Gap')).waitForValue('11');
    await openTokensPanel(harness);

    // Variant replacement must preserve instance-local scalar overrides rather
    // than re-inheriting the alternate main's values. Structural layout modes
    // remain source-owned; the sourced instance width is exercised below.
    await (
      await harness.editor.property('Variant')
    ).chooseOption(TOKENS_FIXTURE.componentVariantAlt);
    await (await harness.editor.property('Gap')).waitForValue('11');
    await (
      await harness.editor.property('Variant')
    ).chooseOption(TOKENS_FIXTURE.componentVariant);
    await (await harness.editor.property('Gap')).waitForValue('11');
    await (await harness.editor.property('Per-side padding')).click();
    await applyTokenFromMenu(harness, dimension, ['Sizing', 'Width']);
    await applyTokenFromMenu(harness, 'spacing.lg', ['Padding Left']);
    await waitForTokenBinding(harness, 'Width', dimension);
    await waitForTokenBinding(harness, 'Padding left', 'spacing.lg');
    await (
      await harness.editor.property('Variant')
    ).chooseOption(TOKENS_FIXTURE.componentVariantAlt);
    // The 48px width source remains bound, but current Auto Layout clamps the
    // rendered box to the alternate variant's 46 + 20 horizontal padding.
    await (await harness.editor.property('Width')).waitForValue('66');
    await (await harness.editor.property('Padding left')).waitForValue('46');
    await evidence('AL-PROBE-055', async () => {
      await waitForTokenBinding(harness, 'Width', dimension);
      await waitForTokenBinding(harness, 'Padding left', 'spacing.lg');
      await (await harness.editor.property('Width')).waitForValue('66');
      await (await harness.editor.property('Padding left')).waitForValue('46');
    });
    await (
      await harness.editor.property('Variant')
    ).chooseOption(TOKENS_FIXTURE.componentVariant);
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);

    await selectNode(harness, [
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    await applyTokenFromMenu(harness, 'layout.minimum', ['Minimum Width']);
    await applyTokenFromMenu(harness, 'layout.maximum', ['Maximum Width']);
    await waitForTokenBinding(harness, 'Min width', 'layout.minimum');
    await waitForTokenBinding(harness, 'Max width', 'layout.maximum');
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await (await harness.editor.property('Width')).setNumber(50);
    await applySpacingTokenToAllPaddings(harness, 'layout.padding');
    const conflictStrokes = harness.editor.appearance('stroke');
    if ((await conflictStrokes.count()) === 0) await conflictStrokes.add();
    await (
      await conflictStrokes.item(1).control('position')
    ).chooseOption('Inside');
    await applyTokenFromMenu(harness, 'layout.stroke', ['Stroke Width']);

    await authorTokenTheme(harness, {
      group: 'Layout mode',
      name: 'Core layout',
      enables: ['Core'],
    });
    await authorTokenTheme(harness, {
      group: 'Layout mode',
      name: 'Reference layout',
      enables: ['Primitives'],
    });
    await authorTokenTheme(harness, {
      group: 'Constraint mode',
      name: 'Normal constraints',
      enables: ['Layout constraints normal'],
    });
    await authorTokenTheme(harness, {
      group: 'Constraint mode',
      name: 'Conflicting constraints',
      enables: ['Layout constraints conflict'],
    });
    await activateTokenThemes(harness, ['Normal constraints']);
    await selectNode(harness, [
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    await (await harness.editor.property('Min width')).waitForValue('40');
    await (await harness.editor.property('Max width')).waitForValue('100');
    await activateTokenThemes(harness, ['Conflicting constraints']);
    await (await harness.editor.property('Min width')).waitForValue('120');
    await (await harness.editor.property('Max width')).waitForValue('80');
    expect((await exactBounds(harness, TOKENS_FIXTURE.autoItemA)).width).toBe(
      120,
    );
    await waitForTokenBinding(harness, 'Min width', 'layout.minimum');
    await waitForTokenBinding(harness, 'Max width', 'layout.maximum');
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    expect((await exactBounds(harness, TOKENS_FIXTURE.autoFrame)).width).toBe(
      160,
    );
    await evidence('AL-E2E-TOKEN-005', async () => {
      expect((await exactBounds(harness, TOKENS_FIXTURE.autoFrame)).width).toBe(
        160,
      );
    });
    await evidence('AL-PROBE-100', async () => {
      await selectNode(harness, [
        TOKENS_FIXTURE.autoFrame,
        TOKENS_FIXTURE.autoItemA,
      ]);
      await (await harness.editor.property('Min width')).waitForValue('120');
      await (await harness.editor.property('Max width')).waitForValue('80');
      await waitForTokenBinding(harness, 'Min width', 'layout.minimum');
      await waitForTokenBinding(harness, 'Max width', 'layout.maximum');
    });
    await evidence('AL-PROBE-101', async () => {
      await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
      await (await harness.editor.property('Per-side padding')).click();
      expect((await exactBounds(harness, TOKENS_FIXTURE.autoFrame)).width).toBe(
        160,
      );
      await waitForTokenBinding(harness, 'Padding left', 'layout.padding');
      await waitForTokenBinding(harness, 'Stroke 1 width', 'layout.stroke');
    });
    await activateTokenThemes(harness, ['Normal constraints']);
    await activateTokenThemes(harness, ['Reference layout']);
    // Disabling Core makes the source temporarily unavailable, so the last
    // complete resolved snapshot (46) is preserved until Core is enabled again.
    await (await harness.editor.property('Gap')).waitForValue('46');
    await waitForTokenBinding(harness, 'Gap', 'spacing.lg');
    await activateTokenThemes(harness, ['Core layout']);
    await (await harness.editor.property('Gap')).waitForValue('46');
    await evidence('AL-E2E-TOKEN-002', async () => {
      await waitForTokenBinding(harness, 'Gap', 'spacing.lg');
      await (await harness.editor.property('Gap')).waitForValue('46');
    });

    // Direct manipulation is an explicit scalar edit: the handle detaches the
    // inherited Width source, while one undo restores both value and binding.
    await selectNode(harness, [
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    const widthBeforeHandle = await exactBounds(
      harness,
      TOKENS_FIXTURE.autoItemA,
    );
    // The Tokens workspace shifts the floating Layers panel over this handle
    // on the native canvas. Close it so the physical pointer reaches canvas.
    await closeTokensPanel(harness);
    await (
      await harness.editor.handle(
        `${TOKENS_FIXTURE.autoItemA} — right resize handle`,
      )
    ).dragBy({ x: 30, y: 0 });
    await waitForTokenBinding(harness, 'Width', UNBOUND);
    expect(
      (await exactBounds(harness, TOKENS_FIXTURE.autoItemA)).width,
    ).toBeGreaterThan(widthBeforeHandle.width);
    await harness.input.keyboard.press('Meta+z');
    await waitForTokenBinding(harness, 'Width', dimension);
    expect(await exactBounds(harness, TOKENS_FIXTURE.autoItemA)).toEqual(
      widthBeforeHandle,
    );
    await evidence('AL-PROBE-045', async () => {
      await waitForTokenBinding(harness, 'Width', dimension);
      expect(await exactBounds(harness, TOKENS_FIXTURE.autoItemA)).toEqual(
        widthBeforeHandle,
      );
    });
    await openTokensPanel(harness);

    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await (await harness.editor.property('Per-side padding')).click();

    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      const field = `Padding ${edge}`;
      await (await harness.editor.property(field)).setNumber(44);
      await waitForTokenBinding(harness, field, UNBOUND);
      await (await harness.editor.property(field)).waitForValue('44');
    }
    await (await harness.editor.property('Row gap')).setNumber(13);
    await (await harness.editor.property('Row gap')).waitForValue('13');
    await (await harness.editor.property('Gap')).setNumber(19);
    await waitForTokenBinding(harness, 'Gap', UNBOUND);
    await (await harness.editor.property('Gap')).waitForValue('19');
    await harness.input.keyboard.press('Meta+z');
    await waitForTokenBinding(harness, 'Gap', 'spacing.lg');
    await (await harness.editor.property('Gap')).waitForValue('46');
    await harness.input.keyboard.press('Meta+Shift+z');
    await (await harness.editor.property('Gap')).waitForValue('19');
    await selectNode(harness, [
      TOKENS_FIXTURE.autoFrame,
      TOKENS_FIXTURE.autoItemA,
    ]);
    for (const field of [
      'Width',
      'Height',
      'Min width',
      'Max width',
      'Min height',
      'Max height',
    ]) {
      await (await harness.editor.property(field)).setNumber(48);
      await waitForTokenBinding(harness, field, UNBOUND);
    }
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await (await harness.editor.property('Stroke 1 width')).setNumber(12);
    await waitForTokenBinding(harness, 'Stroke 1 width', UNBOUND);
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame, TOKENS_FIXTURE.text]);
    await (await harness.editor.property('Size')).setNumber(44);
    await waitForTokenBinding(harness, 'Size', UNBOUND);
    await evidence('AL-E2E-TOKEN-004', async () => {
      await waitForTokenBinding(harness, 'Size', UNBOUND);
      await (await harness.editor.property('Size')).waitForValue('44');
    });
    await evidence('AL-PROBE-081', async () => {
      await waitForTokenBinding(harness, 'Size', UNBOUND);
    });
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await reloadAt100Percent(harness);
    await selectNode(harness, [TOKENS_FIXTURE.autoFrame]);
    await waitForTokenBinding(harness, 'Gap', UNBOUND);
    await (await harness.editor.property('Gap')).waitForValue('19');
    await (await harness.editor.property('Row gap')).waitForValue('13');
  });

  it(title('F9'), async () => {
    const harness = await prepare();
    await harness.editor.selectLayerPath(['AL Horizontal']);
    await harness.editor.addLayerPathToSelection(['AL Vertical']);
    await harness.editor.waitForSelectedNames(['AL Horizontal', 'AL Vertical']);
    await (await harness.editor.property('Gap')).waitForValue('10.00');
    await (await harness.editor.property('Gap')).setNumber(18);
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Gap')).waitForValue('18');

    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Gap')).waitForValue('18');
    await harness.input.keyboard.press('Meta+z');
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Gap')).waitForValue('10');
    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Gap')).waitForValue('10');
    await harness.input.keyboard.press('Meta+Shift+z');
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Gap')).waitForValue('18');
    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Gap')).waitForValue('18');

    // A mixed physical-edge edit writes the same left edge to both axes while
    // preserving every unrelated authored edge and collapses to one undo.
    await harness.editor.selectLayerPath(['AL Horizontal']);
    await harness.editor.addLayerPathToSelection(['AL Vertical']);
    await harness.editor.waitForSelectedNames(['AL Horizontal', 'AL Vertical']);
    await (await harness.editor.property('Per-side padding')).click();
    await (await harness.editor.property('Padding left')).setNumber(15);
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Padding left')).waitForValue('15');
    await (await harness.editor.property('Padding top')).waitForValue('10');
    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Padding left')).waitForValue('15');
    await (await harness.editor.property('Padding top')).waitForValue('10');
    await harness.input.keyboard.press('Meta+z');
    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Padding left')).waitForValue('10');
    await selectPath(harness, ['AL Vertical']);
    await (await harness.editor.property('Padding left')).waitForValue('10');
    await harness.input.keyboard.press('Meta+Shift+z');
    await evidence('FIG-OBS-066', async () => {
      await selectPath(harness, ['AL Horizontal']);
      await (await harness.editor.property('Padding left')).waitForValue('15');
      await (await harness.editor.property('Padding top')).waitForValue('10');
      await selectPath(harness, ['AL Vertical']);
      await (await harness.editor.property('Padding left')).waitForValue('15');
      await (await harness.editor.property('Padding top')).waitForValue('10');
    });
    await evidence('AL-E2E-MULTI-001', async () => {
      await (await harness.editor.property('Padding left')).waitForValue('15');
      await (await harness.editor.property('Gap')).waitForValue('18');
    });
    await evidence('AL-E2E-MULTI-002', async () => {
      await (await harness.editor.property('Padding top')).waitForValue('10');
    });
    await evidence('AL-PROBE-095', async () => {
      await (await harness.editor.property('Padding left')).waitForValue('15');
      await (await harness.editor.property('Padding top')).waitForValue('10');
    });

    await selectPath(harness, ['AL Horizontal']);
    await (await harness.editor.property('Width')).setNumber(280);
    await (await harness.editor.node('AL H A')).click();
    await (
      await harness.editor.node('AL V A')
    ).click({ whileHolding: ['Shift'] });
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 99 });
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 75 });

    await (await harness.editor.node('AL H A')).click();
    await (
      await harness.editor.node('AL V A')
    ).click({ whileHolding: ['Shift'] });
    await (await harness.editor.property('Toggle size limits')).click();
    await (await harness.editor.property('Min height')).setNumber(40);
    await (await harness.editor.property('Max height')).setNumber(70);
    for (const path of [
      ['AL Horizontal', 'AL H A'],
      ['AL Vertical', 'AL V A'],
    ] as const) {
      await selectPath(harness, path);
      await (await harness.editor.property('Min height')).waitForValue('40');
      await (await harness.editor.property('Max height')).waitForValue('70');
    }
    await evidence('AL-E2E-MULTI-003', async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fill');
      await (await harness.editor.property('Min height')).waitForValue('40');
      await (await harness.editor.property('Max height')).waitForValue('70');
    });
    await evidence('AL-PROBE-097', async () => {
      expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 75 });
      await (await harness.editor.property('Min height')).waitForValue('40');
    });
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 99 });
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 75 });
    await (await harness.editor.property('Min height')).waitForValue('40');
    await (await harness.editor.property('Max height')).waitForValue('');
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 99 });
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 75 });
    await (await harness.editor.property('Min height')).waitForValue('');
    await (await harness.editor.property('Max height')).waitForValue('');
    await harness.input.keyboard.press('Meta+z');
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 60 });
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 60 });
    await harness.input.keyboard.press('Meta+Shift+z');
    expect(await exactBounds(harness, 'AL H A')).toMatchObject({ width: 99 });
    expect(await exactBounds(harness, 'AL V A')).toMatchObject({ width: 75 });
    await harness.input.keyboard.press('Meta+Shift+z');
    await harness.input.keyboard.press('Meta+Shift+z');
    await (await harness.editor.property('Min height')).waitForValue('40');
    await (await harness.editor.property('Max height')).waitForValue('70');

    await selectPath(harness, ['AL Horizontal']);
    await harness.editor.addLayerPathToSelection(['AL Plain Frame']);
    await harness.editor.waitForSelectedNames([
      'AL Horizontal',
      'AL Plain Frame',
    ]);
    const mixedHorizontal = await exactBounds(harness, 'AL Horizontal');
    const mixedPlain = await exactBounds(harness, 'AL Plain Frame');
    await harness.input.keyboard.press('Shift+a');
    const mixedNames = await harness.editor.selectedNames();
    expect(mixedNames).toHaveLength(1);
    const mixedWrapper = mixedNames[0];
    if (
      !mixedWrapper ||
      mixedWrapper === 'AL Horizontal' ||
      mixedWrapper === 'AL Plain Frame'
    )
      throw new Error('Mixed selection must select a new outer wrapper');
    await evidence('AL-E2E-MULTI-004', async () => {
      await waitForSpacing(harness, 'between');
      await selectPath(harness, [mixedWrapper, 'AL Horizontal']);
      await (await harness.editor.property('Gap')).waitForValue('18');
      await selectPath(harness, [mixedWrapper, 'AL Plain Frame']);
      await waitForAbsentByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Gap',
      );
    });
    await harness.input.keyboard.press('Meta+z');
    await evidence('AL-PROBE-096', async () => {
      await selectPath(harness, ['AL Horizontal']);
      expect(await exactBounds(harness, 'AL Horizontal')).toEqual(
        mixedHorizontal,
      );
      await selectPath(harness, ['AL Plain Frame']);
      expect(await exactBounds(harness, 'AL Plain Frame')).toEqual(mixedPlain);
    });
    await harness.input.keyboard.press('Meta+Shift+z');
    await selectPath(harness, [mixedWrapper, 'AL Horizontal']);
    await selectPath(harness, [mixedWrapper, 'AL Plain Frame']);
    await harness.input.keyboard.press('Meta+z');

    // The following drag spans an excluded child and a flow child. The absolute
    // child moves freely while the flow child reorders independently; neither
    // silently changes participation mode.
    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await (await harness.editor.property('Toggle absolute position')).click();

    await selectPath(harness, ['AL Horizontal', 'AL H A']);
    await harness.editor.addLayerPathToSelection(['AL Horizontal', 'AL H B']);
    const absoluteBeforeDrag = await exactBounds(harness, 'AL H A');
    await (await harness.editor.node('AL H A')).dragBy({ x: 170, y: 0 });
    const run = await harness.editor.layerTreeOrder([
      ['AL Horizontal', 'AL H C'],
      ['AL Horizontal', 'AL H A'],
      ['AL Horizontal', 'AL H B'],
    ]);
    expect(run).toEqual(['AL H B', 'AL H C', 'AL H A']);
    expect((await exactBounds(harness, 'AL H A')).x).toBeGreaterThan(
      absoluteBeforeDrag.x,
    );
    expect((await exactBounds(harness, 'AL H B')).x).toBeGreaterThan(
      (await exactBounds(harness, 'AL H C')).x,
    );
    await checkScopedCreationContract(harness);
    await reloadAt100Percent(harness);
  });

  it(title('F10'), async () => {
    const harness = await prepare();
    const frame = 'AL Horizontal';
    const horizontalPadding = () =>
      harness.editor.property('Padding left and right');
    const verticalPadding = () =>
      harness.editor.property('Padding top and bottom');
    const gap = () => harness.editor.property('Gap');
    await selectPath(harness, [frame]);
    const a = await exactBounds(harness, 'AL H A');
    const b = await exactBounds(harness, 'AL H B');
    const c = await exactBounds(harness, 'AL H C');

    // Positive local-axis movement grows that padding side only.
    await dragSpacingKnob(harness, frame, 'left padding', { x: 15, y: 0 });
    await evidence('AL-E2E-CANVAS-001', async () => {
      await (await horizontalPadding()).waitForValue('25, 10');
      await waitForNodeBounds(harness, 'AL H A', { x: a.x + 15 });
    });
    await harness.input.keyboard.press('Meta+z');
    await evidence('AL-E2E-CANVAS-007', async () => {
      await (await horizontalPadding()).waitForValue('10');
      await waitForNodeBounds(harness, 'AL H A', { x: a.x });
    });

    await dragSpacingKnob(harness, frame, 'right padding', { x: 15, y: 0 });
    await evidence('AL-E2E-CANVAS-002', async () => {
      await (await horizontalPadding()).waitForValue('10, 25');
    });
    await harness.input.keyboard.press('Meta+z');
    await (await horizontalPadding()).waitForValue('10');

    await dragSpacingKnob(harness, frame, 'bottom padding', { x: 0, y: 15 });
    await (await verticalPadding()).waitForValue('10, 25');
    await (await horizontalPadding()).waitForValue('10');
    await harness.input.keyboard.press('Meta+z');
    await (await verticalPadding()).waitForValue('10');

    await dragSpacingKnob(harness, frame, 'left padding', { x: 13, y: 0 }, [
      'Shift',
    ]);
    await evidence('AL-E2E-CANVAS-003', async () => {
      await (await horizontalPadding()).waitForValue('20, 10');
    });
    await harness.input.keyboard.press('Meta+z');
    await (await horizontalPadding()).waitForValue('10');

    await dragSpacingKnob(harness, frame, 'left padding', { x: 15, y: 0 }, [
      'Alt',
    ]);
    await evidence('AL-E2E-CANVAS-004', async () => {
      await (await horizontalPadding()).waitForValue('25');
      await (await verticalPadding()).waitForValue('10');
    });
    await harness.input.keyboard.press('Meta+z');
    await (await horizontalPadding()).waitForValue('10');

    await dragSpacingKnob(harness, frame, 'left padding', { x: 13, y: 0 }, [
      'Alt',
      'Shift',
    ]);
    await evidence('AL-E2E-CANVAS-005', async () => {
      await waitForUniformPadding(harness, '23');
    });
    await harness.input.keyboard.press('Meta+z');
    await waitForUniformPadding(harness, '10');

    await cancelSpacingKnobDrag(harness, frame, 'left padding', {
      x: 15,
      y: 0,
    });
    await evidence('AL-E2E-CANVAS-006', async () => {
      await (await horizontalPadding()).waitForValue('10');
      await waitForNodeBounds(harness, 'AL H A', { x: a.x });
    });

    await dragSpacingKnob(harness, frame, 'gap 1', { x: 10, y: 0 });
    await evidence('AL-E2E-CANVAS-008', async () => {
      await (await gap()).waitForValue('20');
      await waitForNodeBounds(harness, 'AL H B', { x: b.x + 10 });
      await waitForNodeBounds(harness, 'AL H C', { x: c.x + 20 });
    });
    await harness.input.keyboard.press('Meta+z');
    await (await gap()).waitForValue('10');

    await editSpacingInline(harness, frame, 'left padding', 30, 'Enter');
    await evidence('AL-E2E-CANVAS-009', async () => {
      await (await horizontalPadding()).waitForValue('30, 10');
    });
    await harness.input.keyboard.press('Meta+z');
    await (await horizontalPadding()).waitForValue('10');

    await editSpacingInline(harness, frame, 'left padding', 35, 'click-frame');
    await evidence('AL-E2E-CANVAS-010', async () => {
      await (await horizontalPadding()).waitForValue('35, 10');
    });
    await harness.input.keyboard.press('Meta+z');
    await (await horizontalPadding()).waitForValue('10');

    await editSpacingInline(harness, frame, 'left padding', 40, 'Escape');
    await evidence('AL-E2E-CANVAS-011', async () => {
      await (await horizontalPadding()).waitForValue('10');
      await waitForNodeBounds(harness, 'AL H A', { x: a.x });
    });

    // The gap band is sampled clear of the gap knob at the band's middle.
    const away = await pointBelow(harness, frame);
    await hoverPoint(harness, away);
    const band = await markCanvas(
      harness,
      await gapPoint(harness, 'AL H A', 'AL H B', 0.2),
    );
    await hoverPoint(harness, await gapPoint(harness, 'AL H A', 'AL H B'));
    await evidence('AL-E2E-CANVAS-013', async () => {
      await waitForCanvasChange(harness, band);
      await hoverPoint(harness, away);
      await waitForCanvasRestored(harness, band);
    });

    await setSpacing(harness, 'between');
    await waitForNoSpacingKnob(harness, frame, 'gap 1');
    const frameBefore = await exactBounds(harness, frame);
    await dragFromPoint(harness, await gapPoint(harness, 'AL H A', 'AL H B'), {
      x: 20,
      y: 20,
    });
    await evidence('AL-E2E-CANVAS-012', async () => {
      await waitForNodeBounds(harness, frame, {
        x: frameBefore.x + 20,
        y: frameBefore.y + 20,
      });
      await waitForSpacing(harness, 'between');
    });
  });

  it(title('F11'), async () => {
    const harness = await prepare();
    const horizontal = await exactBounds(harness, 'AL Horizontal');
    const gap = () => harness.editor.property('Gap');
    await selectPath(harness, ['AL Horizontal']);

    await (await gap()).setValue('Auto');
    await evidence('AL-E2E-CANVAS-014', async () => {
      await waitForSpacing(harness, 'between');
      await waitForNodeBounds(harness, 'AL H C', { x: horizontal.x + 230 });
    });
    await setSpacing(harness, 'fixed', 10);
    await evidence('AL-E2E-CANVAS-015', async () => {
      await (await gap()).waitForValue('10');
      await waitForNodeBounds(harness, 'AL H C', { x: horizontal.x + 150 });
    });

    await (await harness.editor.property('Height')).setNumber(120);
    await (await harness.editor.property('Top Center alignment')).click();
    await setSpacing(harness, 'between');
    await (await harness.editor.property('Bottom alignment')).click();
    await evidence('AL-E2E-CANVAS-016', async () => {
      await (
        await harness.editor.property('Top alignment')
      ).waitForValue('false');
      await (
        await harness.editor.property('Center alignment')
      ).waitForValue('false');
      await (
        await harness.editor.property('Bottom alignment')
      ).waitForValue('true');
      await waitForNodeBounds(harness, 'AL H A', { y: horizontal.y + 50 });
    });
    await setSpacing(harness, 'fixed', 10);
    await evidence('AL-E2E-CANVAS-017', async () => {
      await (
        await harness.editor.property('Bottom Center alignment')
      ).waitForValue('true');
      await waitForNodeBounds(harness, 'AL H A', {
        x: horizontal.x + 50,
        y: horizontal.y + 50,
      });
    });

    await (await harness.editor.property('Width sizing')).chooseOption('Hug');
    await evidence('AL-E2E-CANVAS-018', async () => {
      await (await harness.editor.property('Width')).waitForValue('Hug');
      await waitForNodeBounds(harness, 'AL Horizontal', { width: 220 });
    });
    await (await harness.editor.property('Width')).setNumber(250);
    await evidence('AL-E2E-CANVAS-019', async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fixed');
      await waitForNodeBounds(harness, 'AL Horizontal', { width: 250 });
    });

    await selectPath(harness, ['AL Horizontal', 'AL H B']);
    await waitForSizingChoices(harness, 'Width', ['Fixed', 'Fill']);
    await (await harness.editor.property('Width sizing')).chooseOption('Fill');
    await evidence('AL-E2E-CANVAS-020', async () => {
      await (
        await harness.editor.property('Width sizing')
      ).waitForValue('fill');
      await waitForNodeBounds(harness, 'AL H B', { width: 90 });
    });

    await selectPath(harness, ['AL Wrapped', 'AL W A']);
    await evidence('AL-E2E-CANVAS-021', async () => {
      await waitForSizingChoices(harness, 'Height', ['Fixed']);
    });
    await selectPath(harness, ['AL Horizontal', 'AL H C']);
    await (await harness.editor.property('Toggle absolute position')).click();
    await evidence('AL-E2E-CANVAS-022', async () => {
      await waitForSizingChoices(harness, 'Width', ['Fixed']);
      await waitForSizingChoices(harness, 'Height', ['Fixed']);
    });

    await selectPath(harness, ['AL Wrapped']);
    const wrapped = await exactBounds(harness, 'AL Wrapped');
    await evidence('AL-E2E-CANVAS-023', async () => {
      await (await gap()).waitForValue('10');
      await (await harness.editor.property('Row gap')).waitForValue('10');
    });
    await (await harness.editor.property('Row gap')).setNumber(30);
    await evidence('AL-E2E-CANVAS-024', async () => {
      await waitForNodeBounds(harness, 'AL W C', { y: wrapped.y + 100 });
      await waitForNodeBounds(harness, 'AL W A', { y: wrapped.y + 10 });
    });

    await (await harness.editor.property('Height sizing')).chooseOption('Hug');
    await waitForNodeBounds(harness, 'AL Wrapped', { height: 170 });
    const vacated = await markCanvas(
      harness,
      await nodeCentre(harness, 'AL W B'),
    );
    const narrowing = await beginResize(harness, 'AL Wrapped', 'right', {
      x: -20,
      y: 0,
    });
    await evidence('AL-E2E-CANVAS-025', async () => {
      await waitForCanvasChange(harness, vacated);
    });
    await narrowing.release();
    await evidence('AL-E2E-CANVAS-026', async () => {
      await waitForNodeBounds(harness, 'AL W B', {
        x: wrapped.x + 10,
        y: wrapped.y + 100,
      });
      await waitForCanvasChange(harness, vacated);
    });
    await evidence('AL-E2E-CANVAS-027', async () => {
      await (
        await harness.editor.property('Height sizing')
      ).waitForValue('hug');
      await waitForNodeBounds(harness, 'AL Wrapped', {
        width: 140,
        height: 350,
      });
    });

    await selectPath(harness, ['AL Vertical', 'AL V A']);
    await harness.input.keyboard.press('Meta+g');
    await harness.editor.renameSelectedLayer('AL V Group');
    const siblingBefore = await exactBounds(harness, 'AL V B');
    const siblingTarget = await markCanvas(
      harness,
      await gapPoint(harness, 'AL V B', 'AL V C'),
    );
    const growing = await beginResize(harness, 'AL V Group', 'bottom', {
      x: 0,
      y: 20,
    });
    await evidence('AL-E2E-CANVAS-028', async () => {
      await waitForCanvasChange(harness, siblingTarget);
    });
    await growing.release();
    await waitForNodeBounds(harness, 'AL V B', { y: siblingBefore.y + 20 });

    await selectPath(harness, ['AL Horizontal']);
    await harness.editor.addLayerPathToSelection(['AL Vertical']);
    await harness.editor.waitForSelectedNames(['AL Horizontal', 'AL Vertical']);
    await (await gap()).setValue('Auto');
    await evidence('AL-E2E-CANVAS-029', async () => {
      for (const frame of ['AL Horizontal', 'AL Vertical'] as const) {
        await selectPath(harness, [frame]);
        await waitForSpacing(harness, 'between');
      }
    });
  });
});
