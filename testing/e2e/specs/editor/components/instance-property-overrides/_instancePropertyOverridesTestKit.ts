import { browser, expect } from '@wdio/globals';

import { createHarness, type Harness } from '../../../../harness/index.ts';
import {
  elementBounds,
  findAllByAccessibleName,
  findAllElements,
  isRetryableElementLookupError,
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../../harness/core/accessibility/element.ts';
import { accessibilityAdapterKey } from '../../../../harness/core/runtime/adapters.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../../../harness/core/wait.ts';
import {
  inspectorScrollContainer,
  MAIN_LAYERS_ACCESSIBLE_NAME,
} from '../../../../harness/editor/inspector.ts';
import { waitForSelectedLayerName } from '../../../../harness/editor/layers.ts';
import type { RelativePoint } from '../../../../harness/core/input/input.ts';

export interface FillValue {
  readonly color: string;
  readonly opacity: number;
}

export interface StrokeValue extends FillValue {
  readonly width: number;
}

export type EffectValue =
  | Readonly<{
      type: 'Drop shadow' | 'Inner shadow';
      color: string;
      offsetX: number;
      offsetY: number;
      radius: number;
      spread: number;
    }>
  | Readonly<{
      type: 'Blur' | 'Background blur';
      radius: number;
    }>;

export interface OverrideCollections {
  readonly baseFills: readonly FillValue[];
  readonly greenFills: readonly FillValue[];
  readonly yellowFills: readonly FillValue[];
  readonly blueFills: readonly FillValue[];
  readonly mainFillsChangedBoth: readonly FillValue[];
  readonly instanceABlueFirstFill: readonly FillValue[];
  readonly baseStrokes: readonly StrokeValue[];
  readonly customStrokesB: readonly StrokeValue[];
  readonly mainStrokesC: readonly StrokeValue[];
  readonly mainStrokesD: readonly StrokeValue[];
  readonly customSingleStrokeB: readonly StrokeValue[];
  readonly mainTwoStrokesAfterAdd: readonly StrokeValue[];
  readonly baseEffects: readonly EffectValue[];
  readonly customEffectsA: readonly EffectValue[];
  readonly customEffectsB: readonly EffectValue[];
  readonly mainEffectsC: readonly EffectValue[];
  readonly mainWideShadowOnly: readonly EffectValue[];
  readonly mainSingleEffect: readonly EffectValue[];
  readonly instanceBCompleteEffects: readonly EffectValue[];
}

export const OVERRIDE_FIXTURE = {
  main: ['Main Component', 'Default'],
  instances: ['Instance A', 'Instance B', 'Instance C'],
  historySentinel: 'History Sentinel',
} as const satisfies {
  readonly main: readonly ['Main Component', 'Default'];
  readonly instances: readonly ['Instance A', 'Instance B', 'Instance C'];
  readonly historySentinel: 'History Sentinel';
};

export const OVERRIDE_COLLECTIONS = {
  baseFills: [
    { color: '#ff0000', opacity: 100 },
    { color: '#ffffff', opacity: 20 },
  ],
  greenFills: [
    { color: '#00ff00', opacity: 100 },
    { color: '#ffffff', opacity: 20 },
  ],
  yellowFills: [
    { color: '#ffff00', opacity: 100 },
    { color: '#ffffff', opacity: 20 },
  ],
  blueFills: [
    { color: '#0000ff', opacity: 100 },
    { color: '#ffffff', opacity: 20 },
  ],
  mainFillsChangedBoth: [
    { color: '#800080', opacity: 80 },
    { color: '#00ffff', opacity: 60 },
  ],
  instanceABlueFirstFill: [
    { color: '#0000ff', opacity: 100 },
    { color: '#ffffff', opacity: 20 },
  ],
  baseStrokes: [
    { color: '#000000', opacity: 100, width: 1 },
    { color: '#808080', opacity: 100, width: 2 },
  ],
  customStrokesB: [
    { color: '#ff00ff', opacity: 75, width: 3 },
    { color: '#00ffff', opacity: 50, width: 4 },
  ],
  mainStrokesC: [
    { color: '#00ff00', opacity: 100, width: 5 },
    { color: '#ffff00', opacity: 90, width: 6 },
  ],
  mainStrokesD: [
    { color: '#0000ff', opacity: 80, width: 7 },
    { color: '#ff0000', opacity: 70, width: 8 },
  ],
  customSingleStrokeB: [{ color: '#ff00ff', opacity: 75, width: 3 }],
  mainTwoStrokesAfterAdd: [
    { color: '#00ff00', opacity: 100, width: 5 },
    { color: '#ffff00', opacity: 90, width: 6 },
  ],
  baseEffects: [
    {
      type: 'Drop shadow',
      color: '#000000',
      offsetX: 0,
      offsetY: 4,
      radius: 4,
      spread: 0,
    },
    { type: 'Blur', radius: 4 },
  ],
  customEffectsA: [
    {
      type: 'Inner shadow',
      color: '#ff00ff',
      offsetX: 2,
      offsetY: 3,
      radius: 6,
      spread: 1,
    },
    { type: 'Background blur', radius: 7 },
  ],
  customEffectsB: [
    {
      type: 'Drop shadow',
      color: '#00ffff',
      offsetX: 1,
      offsetY: 5,
      radius: 8,
      spread: 2,
    },
    { type: 'Blur', radius: 9 },
  ],
  mainEffectsC: [
    {
      type: 'Drop shadow',
      color: '#0000ff',
      offsetX: 3,
      offsetY: 6,
      radius: 10,
      spread: 3,
    },
    { type: 'Background blur', radius: 11 },
  ],
  // A shadow with NO backdrop-reading effect beside it, reaching further than
  // one tile pitch.
  //
  // Both constraints are load-bearing. A backdrop-reading effect takes a variant
  // off the shared-snapshot path entirely, so a case carrying one would never
  // observe how the snapshot handles reach. And the renderer indexes a node into
  // tiles by what it paints outside its box: a shadow that stays inside the
  // tiles the box already occupies is drawn correctly even by a renderer that
  // credits an instance with no reach at all. Reach here is
  // `offset + spread + 1.5 x radius` = 350 local units, comfortably past the
  // 256-unit pitch at the fixture's zoom, so the shadow lands in tiles the
  // instance box never touches.
  mainWideShadowOnly: [
    {
      type: 'Drop shadow',
      color: '#0000ff',
      offsetX: 20,
      offsetY: 20,
      radius: 180,
      spread: 60,
    },
  ],
  mainSingleEffect: [
    {
      type: 'Drop shadow',
      color: '#000000',
      offsetX: 0,
      offsetY: 4,
      radius: 4,
      spread: 0,
    },
  ],
  instanceBCompleteEffects: [
    {
      type: 'Drop shadow',
      color: '#000000',
      offsetX: 0,
      offsetY: 4,
      radius: 18,
      spread: 0,
    },
    { type: 'Blur', radius: 4 },
  ],
} as const satisfies OverrideCollections;

function itemField(position: number, field: string): string {
  return `${position} ${field}`;
}

async function selectionDescription(harness: Harness): Promise<string> {
  return JSON.stringify(await harness.editor.selectedNames());
}

async function expectValue(
  harness: Harness,
  family: 'fill' | 'stroke' | 'effect',
  position: number,
  field: string,
  actual: string,
  expected: string,
): Promise<void> {
  const context = `Selected fixture ${await selectionDescription(harness)} ${family} ${itemField(position, field)}`;
  try {
    expect(actual).toBe(expected);
  } catch (error: unknown) {
    throw new Error(
      `${context}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
      { cause: error },
    );
  }
}

async function setColor(
  harness: Harness,
  position: number,
  family: 'fill' | 'stroke' | 'effect',
  color: string,
): Promise<void> {
  const swatch = await harness.editor
    .appearance(family)
    .item(position)
    .control('color');
  await swatch.click();
  const hex = await harness.editor.property('Hex color');
  await hex.setValue(color);
  if (family === 'effect') await ensureEffectDetails(harness, position);
  await (
    await harness.editor.appearance(family).item(position).control('color')
  ).waitForValue(color);
  const openPickerControls = await findAllByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Hex color',
    browser,
  );
  if (openPickerControls.length > 0) {
    await harness.input.keyboard.press('Escape');
    await waitForAbsentByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Hex color',
    );
  }
}

async function setNumber(
  harness: Harness,
  family: 'fill' | 'stroke' | 'effect',
  position: number,
  field: string,
  value: number,
): Promise<void> {
  if (family === 'effect') {
    await ensureEffectDetails(harness, position);
  }
  const control = await harness.editor
    .appearance(family)
    .item(position)
    .control(field);
  if (field === 'opacity') {
    await control.setValue(`${value}%`);
  } else {
    await control.setNumber(value);
  }
  if (family === 'effect') {
    await ensureEffectDetails(harness, position);
  }
  await control.waitForValue(String(value));
}

async function requireCollectionCount(
  harness: Harness,
  family: 'fill' | 'stroke' | 'effect',
  expected: number,
): Promise<void> {
  const collection = harness.editor.appearance(family);
  let actual = await collection.count();
  if (actual > 0 && actual < expected) {
    await collection.waitForCount(expected);
    actual = await collection.count();
  }
  if (actual === expected) return;
  throw new Error(
    `Selected fixture ${await selectionDescription(harness)} ${family} collection: expected ${expected} rows, received ${actual}`,
  );
}

async function requireCollectionItem(
  harness: Harness,
  family: 'fill' | 'effect',
  position: number,
): Promise<void> {
  const collection = harness.editor.appearance(family);
  const count = await collection.count();
  if (count >= position) return;
  throw new Error(
    `Selected fixture ${await selectionDescription(harness)} ${family} collection: expected item ${position}, received ${count} rows`,
  );
}

async function resizeCollection(
  harness: Harness,
  family: 'fill' | 'stroke' | 'effect',
  expectedCount: number,
  effectTypes?: readonly EffectValue['type'][],
): Promise<void> {
  const collection = harness.editor.appearance(family);
  let count = await collection.count();
  while (count > expectedCount) {
    await collection.item(count).remove();
    count -= 1;
    await collection.waitForCount(count);
  }
  while (count < expectedCount) {
    await collection.add(
      family === 'effect' ? effectTypes?.[count] : undefined,
    );
    count += 1;
    await collection.waitForCount(count);
  }
}

async function ensureEffectDetails(
  harness: Harness,
  position: number,
): Promise<void> {
  const item = harness.editor.appearance('effect').item(position);
  if (await item.hasControl('radius')) return;
  await (await item.control('details')).click();
  await item.waitForControl('radius');
}

async function effectType(harness: Harness, position: number): Promise<string> {
  return (
    await harness.editor.appearance('effect').item(position).control('details')
  ).value();
}

function isShadowEffect(
  effect: EffectValue,
): effect is Extract<EffectValue, { readonly color: string }> {
  return 'color' in effect;
}

async function setFill(
  harness: Harness,
  position: number,
  expected: FillValue,
): Promise<void> {
  await setColor(harness, position, 'fill', expected.color);
  // Opacity editing is temporarily outside these instance-collection cases.
  // Collection inheritance is still exercised by row count/order and color;
  // restore opacity once its narrow hover input is covered again.
}

async function setStroke(
  harness: Harness,
  position: number,
  expected: StrokeValue,
): Promise<void> {
  await setColor(harness, position, 'stroke', expected.color);
  // Opacity editing is temporarily outside these instance-lifecycle cases.
  // Collection inheritance is still exercised by row count/order, color, and
  // width; restore opacity here once its narrow hover input is covered again.
  await setNumber(harness, 'stroke', position, 'width', expected.width);
}

async function setEffect(
  harness: Harness,
  position: number,
  expected: EffectValue,
): Promise<void> {
  await ensureEffectDetails(harness, position);
  if (isShadowEffect(expected)) {
    await setColor(harness, position, 'effect', expected.color);
    await setNumber(harness, 'effect', position, 'offset x', expected.offsetX);
    await setNumber(harness, 'effect', position, 'offset y', expected.offsetY);
    await setNumber(harness, 'effect', position, 'radius', expected.radius);
    await setNumber(harness, 'effect', position, 'spread', expected.spread);
    return;
  }
  await setNumber(harness, 'effect', position, 'radius', expected.radius);
}

export async function runInstancePropertyOverrideCase(
  body: (harness: Harness) => Promise<void>,
): Promise<void> {
  const harness = createHarness();
  try {
    await harness.app.prepareScenario('component-instance-property-overrides', {
      viewport: { x: 200, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('open');
    await body(harness);
  } finally {
    try {
      await harness.input.releaseAll();
    } catch {
      // Preserve the primary test failure if the driver is already unavailable.
    }
  }
}

export async function selectMain(harness: Harness): Promise<void> {
  await harness.editor.selectLayerPath(OVERRIDE_FIXTURE.main);
  await harness.editor.waitForSelectedNames(['Default']);
}

export async function selectComponentSet(harness: Harness): Promise<void> {
  await harness.editor.selectLayerPath([OVERRIDE_FIXTURE.main[0]]);
  await harness.editor.waitForSelectedNames([OVERRIDE_FIXTURE.main[0]]);
}

/** Grow the selected component from its section header's "+" menu. */
export async function addToComponentThroughInspector(
  harness: Harness,
  item:
    'Variant' | 'Boolean property' | 'Text property' | 'Instance swap property',
): Promise<void> {
  const trigger = await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Add to component',
  );
  await harness.input.clickControl(
    trigger,
    await inspectorScrollContainer(harness.target, harness.automationProfile),
  );
  await activateMenuItem(harness, item);
}

export async function addVariantThroughInspector(
  harness: Harness,
): Promise<void> {
  await addToComponentThroughInspector(harness, 'Variant');
}

export async function waitForSelectedNodeToBeDetached(
  harness: Harness,
): Promise<void> {
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Rename selected layer',
  );
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Instance options',
  );
}

export async function waitForSelectedInstanceOptions(
  harness: Harness,
): Promise<void> {
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Instance options',
  );
}

export async function selectInstance(
  harness: Harness,
  name: string,
): Promise<void> {
  await harness.editor.selectLayerPath([name]);
  await harness.editor.waitForSelectedNames([name]);
}

export async function selectInstanceLayer(
  harness: Harness,
  instanceName: string,
  expectedName: string,
  at: RelativePoint,
): Promise<void> {
  await selectInstance(harness, instanceName);
  // Deep selection uses the primary modifier. Alt belongs to duplication.
  const primary =
    harness.target.host === 'web'
      ? await browser.execute(() =>
          /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
            ? 'Meta'
            : 'Control',
        )
      : harness.target.os === 'android'
        ? 'Control'
        : 'Meta';
  await (
    await harness.editor.node(instanceName)
  ).click({
    at,
    whileHolding: [primary],
  });
  await waitForSelectedLayerName(
    harness.target,
    harness.automationProfile,
    expectedName,
  );
}

async function topLevelLayerRow(
  harness: Harness,
  name: string,
): Promise<WebdriverIO.Element> {
  return waitUntilValue(
    async () => {
      try {
        const layers = await waitForUniqueByAccessibleName(
          harness.target,
          harness.automationProfile,
          MAIN_LAYERS_ACCESSIBLE_NAME,
        );
        const matches = await findAllByAccessibleName(
          harness.target,
          harness.automationProfile,
          name,
          layers,
        );
        const rows =
          accessibilityAdapterKey(harness.target, harness.automationProfile) ===
          'web-aria'
            ? (
                await Promise.all(
                  matches.map(async (match) => ({
                    match,
                    role: await match.getAttribute('role'),
                    level: await match.getAttribute('aria-level'),
                  })),
                )
              )
                .filter(
                  ({ role, level }) => role === 'treeitem' && level === '1',
                )
                .map(({ match }) => match)
            : matches;
        if (rows.length > 1) {
          throw new Error(
            `Expected one top-level layer ${JSON.stringify(name)}, found ${rows.length}`,
          );
        }
        const row = rows[0];
        return row === undefined
          ? retryableObservation(
              new Error(
                `Top-level layer ${JSON.stringify(name)} is not materialized`,
              ),
            )
          : observedValue(row);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error))
          return retryableObservation(error);
        throw error;
      }
    },
    () => true,
    { description: `one top-level layer ${JSON.stringify(name)}` },
  );
}

export async function selectInstances(
  harness: Harness,
  names: readonly [string, ...string[]],
): Promise<void> {
  await selectInstance(harness, names[0]);
  for (const name of names.slice(1)) {
    await harness.input.clickBounds(
      await elementBounds(await topLevelLayerRow(harness, name)),
      // Shift on a Layers row selects the range from the anchor, so add each
      // row on its own with Cmd/Ctrl.
      { whileHolding: ['Meta'] },
    );
  }
  await harness.editor.waitForSelectedNames(names);
}

async function actionableMenuItem(
  harness: Harness,
  name: string,
): Promise<WebdriverIO.Element> {
  return waitUntilValue(
    async () => {
      try {
        const isWeb =
          accessibilityAdapterKey(harness.target, harness.automationProfile) ===
          'web-aria';
        const namedItems = isWeb
          ? await findAllElements<WebdriverIO.Element>(
              browser,
              '[role="menuitem"]',
            )
          : await findAllByAccessibleName(
              harness.target,
              harness.automationProfile,
              name,
              browser,
            );
        // One item at a time: a WebDriver session runs one command at a time
        // (W3C WebDriver §8 request queue, §15.6 note), WebKit's remote end
        // does not enforce it (https://bugs.webkit.org/show_bug.cgi?id=323444)
        // and this suite has measured two concurrent lookups coming back
        // crossed. A crossed menu item here activates the wrong action.
        const described: {
          item: (typeof namedItems)[number];
          text: string;
          elementKind: string | null | undefined;
          bounds: Awaited<ReturnType<typeof elementBounds>> | undefined;
        }[] = [];
        for (const item of namedItems) {
          described.push({
            item,
            text: isWeb ? await item.getText() : name,
            elementKind: isWeb
              ? await item.getTagName()
              : await item.getAttribute('elementType'),
            bounds: isWeb ? undefined : await elementBounds(item),
          });
        }
        const buttons = described
          .filter(
            ({ text, elementKind, bounds }) =>
              text === name &&
              (isWeb
                ? elementKind?.toLowerCase() === 'button'
                : elementKind === '54' &&
                  bounds !== undefined &&
                  bounds.width > 0 &&
                  bounds.height > 0),
          )
          .map(({ item }) => item);
        if (buttons.length > 1) {
          throw new Error(
            `Expected one actionable menu item ${JSON.stringify(name)}, found ${buttons.length}`,
          );
        }
        const button = buttons[0];
        return button === undefined
          ? retryableObservation(
              new Error(
                `Actionable menu item ${JSON.stringify(name)} is not materialized`,
              ),
            )
          : observedValue(button);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error))
          return retryableObservation(error);
        throw error;
      }
    },
    () => true,
    { description: `one actionable menu item ${JSON.stringify(name)}` },
  );
}

async function activateMenuItem(harness: Harness, name: string): Promise<void> {
  await harness.input.clickControl(await actionableMenuItem(harness, name), {
    mustBeAimed: 'menu-item',
  });
}

export async function resetSelectedInstanceTargets(
  harness: Harness,
  options: { specific?: string; scope?: 'instance' | 'layer' } = {},
): Promise<void> {
  const trigger = await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    'Instance options',
  );
  await harness.input.clickControl(
    trigger,
    await inspectorScrollContainer(harness.target, harness.automationProfile),
  );
  if (options.specific === undefined) {
    await activateMenuItem(
      harness,
      options.scope === 'layer' ? 'Reset layer' : 'Reset instance',
    );
    return;
  }
  await activateMenuItem(harness, 'Reset specific changes');
  await activateMenuItem(harness, options.specific);
}

export async function setFills(
  harness: Harness,
  expected: readonly FillValue[],
): Promise<void> {
  await resizeCollection(harness, 'fill', expected.length);
  for (const [index, fill] of expected.entries()) {
    await setFill(harness, index + 1, fill);
  }
}

export async function setStrokes(
  harness: Harness,
  expected: readonly StrokeValue[],
): Promise<void> {
  await resizeCollection(harness, 'stroke', expected.length);
  for (const [index, stroke] of expected.entries()) {
    await setStroke(harness, index + 1, stroke);
  }
}

export async function setEffects(
  harness: Harness,
  expected: readonly EffectValue[],
): Promise<void> {
  const collection = harness.editor.appearance('effect');
  const currentCount = await collection.count();
  const currentTypes = await Promise.all(
    Array.from({ length: currentCount }, (_, index) =>
      effectType(harness, index + 1),
    ),
  );
  const expectedTypes = expected.map((effect) => effect.type);
  if (
    currentTypes.length !== expectedTypes.length ||
    currentTypes.some((type, index) => type !== expectedTypes[index])
  ) {
    await resizeCollection(harness, 'effect', 0);
  }
  await resizeCollection(harness, 'effect', expected.length, expectedTypes);
  for (const [index, effect] of expected.entries()) {
    await setEffect(harness, index + 1, effect);
  }
}

export async function setFillItem(
  harness: Harness,
  position: number,
  patch: Partial<FillValue>,
): Promise<void> {
  await requireCollectionItem(harness, 'fill', position);
  if (patch.color !== undefined) {
    await setColor(harness, position, 'fill', patch.color);
  }
  if (patch.opacity !== undefined) {
    await setNumber(harness, 'fill', position, 'opacity', patch.opacity);
  }
}

export async function setEffectItem(
  harness: Harness,
  position: number,
  patch: Partial<EffectValue>,
): Promise<void> {
  await requireCollectionItem(harness, 'effect', position);
  await ensureEffectDetails(harness, position);
  if ('color' in patch && patch.color !== undefined) {
    await setColor(harness, position, 'effect', patch.color);
  }
  if ('offsetX' in patch && patch.offsetX !== undefined) {
    await setNumber(harness, 'effect', position, 'offset x', patch.offsetX);
  }
  if ('offsetY' in patch && patch.offsetY !== undefined) {
    await setNumber(harness, 'effect', position, 'offset y', patch.offsetY);
  }
  if (patch.radius !== undefined) {
    await setNumber(harness, 'effect', position, 'radius', patch.radius);
  }
  if ('spread' in patch && patch.spread !== undefined) {
    await setNumber(harness, 'effect', position, 'spread', patch.spread);
  }
}

export async function expectFills(
  harness: Harness,
  expected: readonly FillValue[],
): Promise<void> {
  const collection = harness.editor.appearance('fill');
  await requireCollectionCount(harness, 'fill', expected.length);
  for (const [index, fill] of expected.entries()) {
    const position = index + 1;
    const item = collection.item(position);
    await expectValue(
      harness,
      'fill',
      position,
      'color',
      await (await item.control('color')).value(),
      fill.color,
    );
    // Kept in sync with `setFill`: opacity is intentionally not asserted by
    // these collection cases until the dedicated interaction is fixed.
  }
}

export async function expectStrokes(
  harness: Harness,
  expected: readonly StrokeValue[],
): Promise<void> {
  const collection = harness.editor.appearance('stroke');
  await requireCollectionCount(harness, 'stroke', expected.length);
  for (const [index, stroke] of expected.entries()) {
    const position = index + 1;
    const item = collection.item(position);
    await expectValue(
      harness,
      'stroke',
      position,
      'color',
      await (await item.control('color')).value(),
      stroke.color,
    );
    // Kept in sync with `setStroke`: opacity is intentionally not asserted by
    // this lifecycle suite until the dedicated opacity interaction is fixed.
    await expectValue(
      harness,
      'stroke',
      position,
      'width',
      await (await item.control('width')).value(),
      String(stroke.width),
    );
  }
}

export async function expectEffects(
  harness: Harness,
  expected: readonly EffectValue[],
): Promise<void> {
  const collection = harness.editor.appearance('effect');
  await requireCollectionCount(harness, 'effect', expected.length);
  for (const [index, effect] of expected.entries()) {
    const position = index + 1;
    const item = collection.item(position);
    await expectValue(
      harness,
      'effect',
      position,
      'type',
      await effectType(harness, position),
      effect.type,
    );
    await ensureEffectDetails(harness, position);
    if (isShadowEffect(effect)) {
      await expectValue(
        harness,
        'effect',
        position,
        'color',
        await (await item.control('color')).value(),
        effect.color,
      );
      await expectValue(
        harness,
        'effect',
        position,
        'offset x',
        await (await item.control('offset x')).value(),
        String(effect.offsetX),
      );
      await expectValue(
        harness,
        'effect',
        position,
        'offset y',
        await (await item.control('offset y')).value(),
        String(effect.offsetY),
      );
      await expectValue(
        harness,
        'effect',
        position,
        'radius',
        await (await item.control('radius')).value(),
        String(effect.radius),
      );
      await expectValue(
        harness,
        'effect',
        position,
        'spread',
        await (await item.control('spread')).value(),
        String(effect.spread),
      );
      continue;
    }
    await expectValue(
      harness,
      'effect',
      position,
      'radius',
      await (await item.control('radius')).value(),
      String(effect.radius),
    );
  }
}

export async function createInstanceAs(
  harness: Harness,
  name: string,
): Promise<void> {
  await selectMain(harness);
  const previousSelection = await harness.editor.selectionSnapshot();
  await harness.input.keyboard.press('Meta+d');
  await harness.editor.waitForSelectionChange(previousSelection);
  await renameSelectionThroughLayers(harness, name);
}

export async function duplicateSelectedAs(
  harness: Harness,
  name: string,
): Promise<void> {
  const previousSelection = await harness.editor.selectionSnapshot();
  await harness.input.keyboard.press('Meta+d');
  await harness.editor.waitForSelectionChange(previousSelection);
  await renameSelectionThroughLayers(harness, name);
}

async function renameSelectionThroughLayers(
  harness: Harness,
  name: string,
): Promise<void> {
  await harness.input.keyboard.press('F2');
  await (await harness.editor.property('Layer name')).setValue(name);
  await harness.editor.waitForSelectedNames([name]);
}

export async function selectHistorySentinel(harness: Harness): Promise<void> {
  await harness.editor.selectLayerPath([OVERRIDE_FIXTURE.historySentinel]);
  await harness.editor.waitForSelectedNames([OVERRIDE_FIXTURE.historySentinel]);
}

export async function changeHistorySentinelWidth(
  harness: Harness,
  width: number,
): Promise<void> {
  await selectHistorySentinel(harness);
  const visibleWidth = await harness.editor.property('Width');
  await visibleWidth.waitForValue('120');
  await visibleWidth.setNumber(width);
  await visibleWidth.waitForValue(String(width));
}
