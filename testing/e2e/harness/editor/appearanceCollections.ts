import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  findAllElements,
  readElementFocused,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type { Input } from '../core/input/input.ts';
import { inspectorScrollContainer } from './inspector.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import { observedValue, waitUntilValue } from '../core/wait.ts';
import { createPropertyControl, type PropertyControl } from './properties.ts';
import { createDialog } from './dialog.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';

export type AppearanceCollectionKind = 'fill' | 'stroke' | 'effect';

export interface AppearanceCollectionItemControl {
  readonly position: number;
  hasControl(field: string): Promise<boolean>;
  waitForControl(field: string): Promise<PropertyControl>;
  control(field: string): Promise<PropertyControl>;
  remove(): Promise<void>;
}

export interface AppearanceCollectionControl {
  count(): Promise<number>;
  waitForCount(expected: number): Promise<void>;
  item(position: number): AppearanceCollectionItemControl;
  add(option?: string): Promise<void>;
}

const COLLECTION_LABELS = {
  fill: 'Fill',
  stroke: 'Stroke',
  effect: 'Effect',
} as const;

const MAX_COLLECTION_ITEMS = 64;

function appearanceRowName(
  kind: AppearanceCollectionKind,
  position: number,
): string {
  return `${COLLECTION_LABELS[kind]} ${position}`;
}

function requireVisibleName(value: string, subject: string): void {
  if (value.trim().length === 0) {
    throw new Error(`Appearance collection ${subject} cannot be empty`);
  }
}

function requirePosition(position: number): void {
  if (!Number.isInteger(position) || position < 1) {
    throw new Error(
      'Appearance collection positions are one-based positive integers',
    );
  }
}

function requireExpectedCount(expected: number): void {
  if (!Number.isInteger(expected) || expected < 0) {
    throw new Error(
      'Expected appearance collection count must be a non-negative integer',
    );
  }
}

export function createAppearanceCollectionControl(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  kind: AppearanceCollectionKind,
): AppearanceCollectionControl {
  const rowName = (position: number) => appearanceRowName(kind, position);
  const fieldName = (position: number, field: string) =>
    `${rowName(position)} ${field}`;

  const count = async (): Promise<number> => {
    for (let position = 1; position <= MAX_COLLECTION_ITEMS; position += 1) {
      const matches = await findAllByAccessibleName(
        target,
        automationProfile,
        rowName(position),
        browser,
      );
      if (matches.length > 1) {
        throw new Error(
          `Expected one appearance collection row ${JSON.stringify(rowName(position))}, found ${matches.length}`,
        );
      }
      if (matches.length === 0) return position - 1;
    }
    throw new Error(
      `Appearance collection ${JSON.stringify(kind)} exceeded ${MAX_COLLECTION_ITEMS} rows`,
    );
  };

  const item = (position: number): AppearanceCollectionItemControl => {
    requirePosition(position);
    return Object.freeze({
      position,
      async hasControl(field: string): Promise<boolean> {
        requireVisibleName(field, 'field');
        const matches = await findAllByAccessibleName(
          target,
          automationProfile,
          fieldName(position, field),
          browser,
        );
        if (matches.length > 1) {
          throw new Error(
            `Expected one appearance collection control ${JSON.stringify(fieldName(position, field))}, found ${matches.length}`,
          );
        }
        return matches.length === 1;
      },
      async waitForControl(field: string): Promise<PropertyControl> {
        requireVisibleName(field, 'field');
        await waitUntilValue(
          async () => observedValue(await this.hasControl(field)),
          (visible) => visible,
          {
            description: `appearance collection control ${JSON.stringify(fieldName(position, field))}`,
          },
        );
        return this.control(field);
      },
      async control(field: string): Promise<PropertyControl> {
        requireVisibleName(field, 'field');
        // Stroke settings are shared by the chosen paint row. Focusing its
        // existing opacity input chooses that row without opening a picker or
        // changing any value, before resolving its width/position controls.
        if (
          kind === 'stroke' &&
          field !== 'color' &&
          field !== 'opacity' &&
          !(await this.hasControl(field))
        ) {
          const opacity = await createPropertyControl(
            target,
            automationProfile,
            input,
            fieldName(position, 'opacity'),
            undefined,
            'takes-focus',
          );
          await opacity.click();
        }
        return createPropertyControl(
          target,
          automationProfile,
          input,
          fieldName(position, field),
          undefined,
          field === 'details' ? 'requires-pointer-event' : undefined,
        );
      },
      async remove(): Promise<void> {
        await input.clickControl(
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            `Remove ${kind} ${position}`,
          ),
          await inspectorScrollContainer(target, automationProfile),
        );
      },
    });
  };

  return Object.freeze({
    count,
    async waitForCount(expected: number): Promise<void> {
      requireExpectedCount(expected);
      await waitUntilValue(
        async () => observedValue(await count()),
        (actual) => actual === expected,
        {
          description: `appearance collection ${JSON.stringify(kind)} count ${expected}`,
        },
      );
    },
    item,
    async add(option?: string): Promise<void> {
      if (option !== undefined) requireVisibleName(option, 'option');
      const scrollOptions = await inspectorScrollContainer(
        target,
        automationProfile,
      );
      await input.clickControl(
        await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          `Add ${kind}`,
        ),
        automationProfile.id === 'macos-mac2'
          ? { ...scrollOptions, mustBeAimed: 'opens-menu' }
          : scrollOptions,
      );
      if (option !== undefined) {
        // Portalled to the document body, so the Inspector is not its scroll
        // container; see the same call in `properties.chooseOption`.
        await input.clickControl(
          await waitForUniqueByAccessibleName(
            target,
            automationProfile,
            option,
          ),
          { mustBeAimed: 'menu-item' },
        );
      }
    },
  });
}

interface AppearancePropertyObservationContext {
  readonly target: Readonly<E2ETarget>;
  readonly automationProfile: Readonly<AutomationProfile>;
  readonly input: Input;
}

type ReadonlyPropertyControl = Pick<PropertyControl, 'value' | 'waitForValue'>;

/**
 * Observe an indexed inspector field through the UI that owns it. Stroke
 * settings belong to the chosen row; an unbound paint opacity lives in its
 * solid-color picker. Open/reveal once around the entire observation (including
 * a wait), then retire only our untouched input focus and our own popup.
 * Selection and authored values are never changed. Focus may return to the
 * swatch, or to the document after temporarily choosing a stroke.
 */
export async function observeAppearanceProperty<Result>(
  context: AppearancePropertyObservationContext,
  name: string,
  observe: (control: ReadonlyPropertyControl) => Promise<Result>,
): Promise<Result> {
  const { target, automationProfile, input } = context;
  const match = /^(Token binding: )?(Fill|Stroke|Effect) ([1-9]\d*) (.+)$/.exec(
    name,
  );
  if (!match)
    return observe(
      await createPropertyControl(target, automationProfile, input, name),
    );
  const [, bindingPrefix, label, positionText, field] = match;
  const kind =
    label === 'Fill' ? 'fill' : label === 'Stroke' ? 'stroke' : 'effect';
  const position = Number(positionText);
  requirePosition(position);
  const collection = createAppearanceCollectionControl(
    target,
    automationProfile,
    input,
    kind,
  );
  const rowName = appearanceRowName(kind, position);
  const row = () =>
    waitForUniqueByAccessibleName(target, automationProfile, rowName);
  const rowMatches = await findAllByAccessibleName(
    target,
    automationProfile,
    name,
    await row(),
  );
  if (rowMatches.length > 1)
    throw new Error(
      `Expected one appearance property ${JSON.stringify(name)} in ${rowName}, found ${rowMatches.length}`,
    );
  if (rowMatches.length === 1)
    return observe(
      await createPropertyControl(target, automationProfile, input, name, row),
    );

  // The selected stroke's settings sit beside (not inside) its paint row.
  const needsStroke =
    kind === 'stroke' && field !== 'color' && field !== 'opacity';
  if (needsStroke && (await collection.item(position).hasControl(field!)))
    return observe(
      await createPropertyControl(target, automationProfile, input, name),
    );
  const needsOpacityPicker =
    !!bindingPrefix && field === 'opacity' && kind !== 'effect';
  if (!needsStroke && !needsOpacityPicker)
    return observe(
      await createPropertyControl(target, automationProfile, input, name),
    );

  if (accessibilityAdapterKey(target, automationProfile) !== 'web-aria')
    throw new Error(
      'Appearance property reveal requires the public DOM inspector',
    );
  const picker = createDialog(target, automationProfile, input, 'Color picker');
  const openPickers = () =>
    findAllByAccessibleName(target, automationProfile, 'Color picker');
  const existing = await openPickers();
  if (existing.length > 1) throw new Error('Expected one Color picker');
  if (existing[0]) {
    const controls = await findAllByAccessibleName(
      target,
      automationProfile,
      name,
      existing[0],
    );
    if (needsOpacityPicker && controls.length === 1)
      return observe(await picker.property(name));
    if (controls.length > 1)
      throw new Error(
        `Ambiguous appearance property ${JSON.stringify(name)} in Color picker`,
      );
    throw new Error(
      `Cannot reveal ${JSON.stringify(name)} while another picker state is open`,
    );
  }
  if (
    (await findAllElements<WebdriverIO.Element>(browser, '[role="dialog"]'))
      .length > 0
  )
    throw new Error(
      `Cannot reveal ${JSON.stringify(name)} while another dialog is open`,
    );
  const editing = await browser.execute(() => {
    const active = document.activeElement;
    return (
      active instanceof HTMLElement &&
      (active.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))
    );
  });
  if (editing)
    throw new Error(
      `Cannot reveal ${JSON.stringify(name)} while an existing text field owns focus`,
    );

  let previousStroke: number | undefined;
  if (kind === 'stroke') {
    const count = await collection.count();
    for (let candidate = 1; candidate <= count; candidate += 1) {
      const element = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        appearanceRowName('stroke', candidate),
      );
      if ((await element.getAttribute('aria-current')) === 'true') {
        if (previousStroke !== undefined)
          throw new Error('Expected one chosen stroke');
        previousStroke = candidate;
      }
    }
    if (count > 1 && previousStroke === undefined)
      throw new Error('The chosen stroke is not observable');
  }
  let ownedPicker: WebdriverIO.Element | undefined;
  let enteredStrokeInput: string | undefined;
  let changedStroke = false;
  const retireUntouchedFocus = async (inputName: string): Promise<void> => {
    const element = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      inputName,
    );
    if (await readElementFocused(target, automationProfile, element))
      await input.keyboard.press('Escape');
  };
  try {
    if (needsStroke) {
      changedStroke =
        previousStroke !== undefined && previousStroke !== position;
      enteredStrokeInput = `${rowName} opacity`;
      await collection.item(position).control(field!);
      await retireUntouchedFocus(enteredStrokeInput);
      enteredStrokeInput = undefined;
      return await observe(
        await createPropertyControl(target, automationProfile, input, name),
      );
    }
    const color = await collection.item(position).control('color');
    // Switching a gradient/image category would author a different paint.
    if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(await color.value()))
      throw new Error(
        `Opacity binding is not exposed for this non-solid ${rowName} paint`,
      );
    changedStroke =
      kind === 'stroke' &&
      previousStroke !== undefined &&
      previousStroke !== position;
    await color.click();
    await picker.waitForOpen();
    const opened = await openPickers();
    if (opened.length !== 1 || !opened[0])
      throw new Error('Expected our Color picker to open');
    ownedPicker = opened[0];
    const controls = await findAllByAccessibleName(
      target,
      automationProfile,
      name,
      opened[0],
    );
    if (controls.length > 1)
      throw new Error(
        `Ambiguous appearance property ${JSON.stringify(name)} in Color picker`,
      );
    if (controls.length === 0) {
      // A bound solid paint starts on Tokens. Returning to its existing Solid
      // tab reveals opacity without changing paint type or any document value.
      await (await picker.property('Solid')).click();
    }
    return await observe(await picker.property(name));
  } finally {
    if (enteredStrokeInput !== undefined)
      await retireUntouchedFocus(enteredStrokeInput);
    if (ownedPicker !== undefined) {
      const open = await openPickers();
      // Embedded WebView lookups mint fresh protocol IDs even for the same
      // DOM element. Compare the observed nodes, as the shared accessibility
      // deduper does, while retaining the exact ownership/replacement guard.
      const samePicker =
        open.length === 1 &&
        open[0] !== undefined &&
        (await browser.execute(
          (owned: unknown, current: unknown) =>
            owned instanceof Element && owned.isConnected && owned === current,
          ownedPicker,
          open[0],
        ));
      if (samePicker) {
        await input.keyboard.press('Escape');
        await picker.waitForClosed();
      } else if (open.length > 0) {
        // eslint-disable-next-line no-unsafe-finally -- Another picker in its place makes what was read worthless.
        throw new Error(
          'The helper-owned Color picker was replaced during observation',
        );
      }
    }
    if (changedStroke && previousStroke !== undefined) {
      await (await collection.item(previousStroke).control('opacity')).click();
      await retireUntouchedFocus(
        `${appearanceRowName('stroke', previousStroke)} opacity`,
      );
    }
  }
}
