import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  isLabelledControlQuery,
  nameFromSelector,
  webNameSelector,
} from '../core/accessibility/_fakeAccessibility.ts';

import { noopInput } from '../core/input/_fakeInput.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  createAppearanceCollectionControl,
  observeAppearanceProperty,
  type AppearanceCollectionControl,
} from '../../../harness/editor/appearanceCollections.ts';
import type { Input } from '../../../harness/core/input/input.ts';

function recordingInput(calls: string[] = []): Input {
  const input = noopInput();
  input.clickControl = async () => {
    calls.push('click');
  };
  input.keyboard.press = async (chord) => {
    calls.push(`press:${chord}`);
  };
  input.keyboard.type = async (value) => {
    calls.push(`type:${value}`);
  };
  return input;
}

function collectionBrowser(
  present: ReadonlySet<string>,
  selectors: string[],
): void {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        selectors.push(selector);
        const name = nameFromSelector(selector);
        if (name === null || !present.has(name)) return [];
        return [
          {
            async getValue() {
              return '100';
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
}

test('appearance collections enumerate and act through indexed accessible names', async () => {
  const selectors: string[] = [];
  collectionBrowser(
    new Set([
      'Fill 1',
      'Fill 2',
      'Fill 2 opacity',
      'Remove fill 2',
      'Add fill',
    ]),
    selectors,
  );
  const calls: string[] = [];
  const fills = createAppearanceCollectionControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'fill',
  );

  assert.equal(await fills.count(), 2);
  assert.equal(fills.item(2).position, 2);
  await fills.item(2).control('opacity');
  await fills.item(2).remove();
  await fills.add();

  assert.ok(selectors.includes(webNameSelector('Fill 1')));
  assert.ok(selectors.includes(webNameSelector('Fill 2')));
  assert.ok(selectors.includes(webNameSelector('Fill 3')));
  assert.ok(selectors.includes(webNameSelector('Fill 2 opacity')));
  assert.ok(selectors.includes(webNameSelector('Remove fill 2')));
  assert.ok(selectors.includes(webNameSelector('Add fill')));
  assert.deepEqual(calls, ['click', 'click']);
});

test('appearance collections choose a real menu option after adding', async () => {
  const selectors: string[] = [];
  collectionBrowser(new Set(['Add effect', 'Drop Shadow']), selectors);
  const calls: string[] = [];
  const effects = createAppearanceCollectionControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'effect',
  );

  await effects.add('Drop Shadow');

  assert.deepEqual(selectors, [
    webNameSelector('Add effect'),
    webNameSelector('Drop Shadow'),
  ]);
  assert.deepEqual(calls, ['click', 'click']);
});

test('Mac2 aims at both the appearance menu trigger and its menu item', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [{ elementId: selector }];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const activations: Array<Parameters<Input['clickControl']>[1]> = [];
  const input = noopInput();
  input.clickControl = async (_element, options) => {
    activations.push(options);
  };

  await createAppearanceCollectionControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
    'effect',
  ).add('Drop Shadow');

  assert.equal(activations.length, 2);
  assert.equal(activations[0]?.mustBeAimed, 'opens-menu');
  assert.equal(activations[1]?.mustBeAimed, 'menu-item');
});

test('Mac2 dispatches an actual pointer event to an effect disclosure', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [{ elementId: selector }];
      },
      async crystalReadAccessibleControlValue(name: string) {
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: name,
          value: 'Drop Shadow',
        };
      },
    },
    false,
  );
  const activations: Array<Parameters<Input['clickControl']>[1]> = [];
  const input = noopInput();
  input.clickControl = async (_element, options) => {
    activations.push(options);
  };

  const details = await createAppearanceCollectionControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
    'effect',
  )
    .item(1)
    .control('details');
  await details.click();

  assert.equal(activations.length, 1);
  assert.equal(activations[0]?.mustBeAimed, 'requires-pointer-event');
});

test('appearance collections reject invalid visible positions and names', async () => {
  const selectors: string[] = [];
  collectionBrowser(new Set(), selectors);
  const fills = createAppearanceCollectionControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'fill',
  );

  assert.throws(() => fills.item(0), /one-based/i);
  await assert.rejects(fills.item(1).hasControl('   '), /field/i);
  await assert.rejects(fills.item(1).control('   '), /field/i);
  await assert.rejects(fills.add('   '), /option/i);
  assert.deepEqual(selectors, []);
});

test('hasControl observes an accessible control once without waiting', async () => {
  const selectors: string[] = [];
  let waitCalled = false;
  collectionBrowser(new Set(), selectors);
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        selectors.push(selector);
        return [];
      },
      async waitUntil() {
        waitCalled = true;
        return true;
      },
    },
    false,
  );
  const fills = createAppearanceCollectionControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'fill',
  );

  assert.equal(await fills.item(2).hasControl('opacity'), false);
  assert.deepEqual(selectors, [webNameSelector('Fill 2 opacity')]);
  assert.equal(waitCalled, false);
});

test('waitForCount polls indexed row visibility until the expected count appears', async () => {
  let count = 1;
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        selectors.push(selector);
        const match = /^Fill (\d+)$/.exec(nameFromSelector(selector) ?? '');
        return match !== null && Number(match[1]) <= count ? [{}] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), false);
        count = 2;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const fills = createAppearanceCollectionControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'fill',
  );

  await fills.waitForCount(2);

  assert.deepEqual(selectors, [
    webNameSelector('Fill 1'),
    webNameSelector('Fill 2'),
    webNameSelector('Fill 1'),
    webNameSelector('Fill 2'),
    webNameSelector('Fill 3'),
  ]);
});

test('appearance collections wait for an indexed control to become visible', async () => {
  let radiusVisible = false;
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        selectors.push(selector);
        if (selector !== webNameSelector('Effect 1 radius') || !radiusVisible)
          return [];
        return [
          {
            async getValue() {
              return '4';
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), false);
        radiusVisible = true;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const effects = createAppearanceCollectionControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'effect',
  );

  const radius = await effects.item(1).waitForControl('radius');

  assert.equal(await radius.value(), '4');
  assert.deepEqual(selectors, [
    webNameSelector('Effect 1 radius'),
    webNameSelector('Effect 1 radius'),
    webNameSelector('Effect 1 radius'),
    webNameSelector('Effect 1 radius'),
  ]);
});

test('Mac2 uses the same indexed names through native title selectors', async () => {
  const selectors: string[] = [];
  const present = new Set([
    'Fill 1',
    'Fill 2 opacity',
    'Remove fill 2',
    'Add fill',
    // These controls live in the Inspector, so clicking one locates the panel
    // first — it is the scroll container, and only a named container is ever
    // scrolled toward.
    'Inspector',
  ]);
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        selectors.push(selector);
        const match = /title == '(.+)'/.exec(selector);
        if (match === null || !present.has(match[1] ?? '')) return [];
        return [
          {
            async getValue() {
              return '100';
            },
          },
        ];
      },
      async crystalReadAccessibleControlValue() {
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: 'Fill 2 opacity',
          value: '100',
        };
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const fills: AppearanceCollectionControl = createAppearanceCollectionControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    recordingInput(),
    'fill',
  );

  assert.equal(await fills.count(), 1);
  await fills.item(2).control('opacity');
  await fills.item(2).remove();
  await fills.add();

  assert.deepEqual(selectors, [
    "-ios predicate string:title == 'Fill 1'",
    "-ios predicate string:title == 'Fill 2'",
    "-ios predicate string:title == 'Fill 2 opacity'",
    "-ios predicate string:title == 'Remove fill 2'",
    "-ios predicate string:title == 'Inspector'",
    "-ios predicate string:title == 'Inspector'",
    "-ios predicate string:title == 'Add fill'",
  ]);
});

function observationSurface(
  options: {
    picker?: 'matching' | 'foreign';
    focus?: boolean;
    duplicate?: boolean;
    solid?: boolean;
    dialog?: boolean;
    opacityReadouts?: 0 | 2;
    freshReferences?: boolean;
  } = {},
) {
  let chosen = 2;
  let reference = 0;
  let pickerNode = {};
  let picker = options.picker;
  let focus = options.focus ? 'foreign draft' : '';
  const calls: string[] = [];
  const input = noopInput();
  const element = (name: string, value: string, scope = '') => ({
    elementId: `${options.freshReferences ? ++reference : ''}:${scope}:${name}`,
    nodeIdentity: name === 'Color picker' ? pickerNode : undefined,
    async getValue() {
      return value;
    },
    async getTagName() {
      return name.startsWith('Stroke ') && name.endsWith('opacity')
        ? 'input'
        : 'button';
    },
    async getAttribute(attribute: string) {
      if (attribute === 'aria-label') return name;
      if (attribute === 'role' && name === 'Color picker') return 'dialog';
      if (attribute === 'role' && /^Stroke [12]$/.test(name)) return 'group';
      if (attribute === 'aria-current')
        return name === `Stroke ${chosen}` ? 'true' : null;
      return null;
    },
    async isFocused() {
      return focus === name;
    },
    async $$(selector: string) {
      return query(selector, name);
    },
  });
  const query = (selector: string, scope = ''): object[] => {
    if (isLabelledControlQuery(selector)) return [];
    if (selector === '[role="dialog"]')
      return picker
        ? [element('Color picker', '', 'dialog')]
        : options.dialog
          ? [element('Token picker', '', 'dialog')]
          : [];
    const name = nameFromSelector(selector);
    if (name === null) return [];
    if (scope === 'Color picker') {
      if (name === 'Token binding: Fill 1 opacity' && picker === 'matching')
        return Array.from({ length: options.opacityReadouts ?? 1 }, (_, i) =>
          element(name, 'unbound', `${scope}:${i}`),
        );
      return [];
    }
    if (scope === 'Fill 1') {
      if (name === 'Fill 1 color')
        return [element(name, options.solid === false ? '' : '#FFFFFF')];
      return [];
    }
    if (scope) return [];
    if (name === 'Fill 1' || name === 'Stroke 1' || name === 'Stroke 2')
      return [element(name, '', 'row')];
    if (name === 'Color picker' && picker) return [element(name, '', 'dialog')];
    if (name === 'Fill 1 color')
      return [element(name, options.solid === false ? '' : '#FFFFFF')];
    if (name === 'Stroke 1 opacity' || name === 'Stroke 2 opacity')
      return [element(name, '100')];
    if (name === `Stroke ${chosen} width`) return [element(name, '12')];
    if (name === `Token binding: Stroke ${chosen} width`) {
      const result = [element(name, 'stroke.width.thick')];
      if (options.duplicate) result.push(element(name, 'other', 'duplicate'));
      return result;
    }
    return [];
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return query(selector);
      },
      async execute(_callback: unknown, ...args: { nodeIdentity?: object }[]) {
        if (args.length === 2)
          return (
            args[0]?.nodeIdentity !== undefined &&
            args[0]?.nodeIdentity === args[1]?.nodeIdentity
          );
        return focus !== '';
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { timeoutMsg?: string },
      ) {
        for (let i = 0; i < 3; i += 1) if (await condition()) return true;
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
  input.clickControl = async (control) => {
    const name = control.elementId.split(':').at(-1)!;
    calls.push(`click:${name}`);
    if (name === 'Fill 1 color') {
      picker = 'matching';
      pickerNode = {};
    }
    if (name === 'Stroke 1 opacity' || name === 'Stroke 2 opacity') {
      chosen = name === 'Stroke 1 opacity' ? 1 : 2;
      focus = name;
    }
  };
  input.keyboard.press = async (key) => {
    calls.push(`press:${key}`);
    assert.equal(key, 'Escape');
    if (picker) picker = undefined;
    else focus = '';
  };
  return {
    context: {
      target: WEB_TARGET,
      automationProfile: WEB_CHROMIUM_PROFILE,
      input,
    },
    calls,
    replacePicker: () => {
      pickerNode = {};
    },
    chosen: () => chosen,
    picker: () => picker,
    focus: () => focus,
  };
}

test('appearance observations choose and restore the stroke once around the complete wait', async () => {
  const surface = observationSurface();
  await observeAppearanceProperty(
    surface.context,
    'Token binding: Stroke 1 width',
    async (control) => {
      await control.waitForValue('stroke.width.thick');
      assert.equal(await control.value(), 'stroke.width.thick');
    },
  );
  assert.equal(surface.chosen(), 2);
  assert.equal(surface.focus(), '');
  assert.deepEqual(surface.calls, [
    'click:Stroke 1 opacity',
    'press:Escape',
    'click:Stroke 2 opacity',
    'press:Escape',
  ]);
});

test('opacity observations open once, read actual unbound, and close on success or callback error', async () => {
  const surface = observationSurface();
  assert.equal(
    await observeAppearanceProperty(
      surface.context,
      'Token binding: Fill 1 opacity',
      (control) => control.value(),
    ),
    'unbound',
  );
  assert.equal(surface.picker(), undefined);
  await assert.rejects(
    observeAppearanceProperty(
      surface.context,
      'Token binding: Fill 1 opacity',
      async () => {
        throw new Error('read failed');
      },
    ),
    /read failed/,
  );
  assert.equal(surface.picker(), undefined);
  assert.deepEqual(surface.calls, [
    'click:Fill 1 color',
    'press:Escape',
    'click:Fill 1 color',
    'press:Escape',
  ]);
});

test('observations preserve matching open pickers and refuse foreign surfaces or drafts', async () => {
  const existing = observationSurface({ picker: 'matching' });
  assert.equal(
    await observeAppearanceProperty(
      existing.context,
      'Token binding: Fill 1 opacity',
      (control) => control.value(),
    ),
    'unbound',
  );
  assert.equal(existing.picker(), 'matching');
  assert.deepEqual(existing.calls, []);
  for (const options of [
    { picker: 'foreign' } as const,
    { focus: true },
    { dialog: true },
  ]) {
    const surface = observationSurface(options);
    await assert.rejects(
      observeAppearanceProperty(
        surface.context,
        'Token binding: Fill 1 opacity',
        (control) => control.value(),
      ),
      /another picker state|existing text field|another dialog/,
    );
    assert.deepEqual(surface.calls, []);
  }
});

test('observations never infer unbound from a missing control or change a non-solid paint', async () => {
  const nonSolid = observationSurface({ solid: false });
  await assert.rejects(
    observeAppearanceProperty(
      nonSolid.context,
      'Token binding: Fill 1 opacity',
      (control) => control.value(),
    ),
    /non-solid/,
  );
  assert.deepEqual(nonSolid.calls, []);
  const duplicate = observationSurface({ duplicate: true });
  await assert.rejects(
    observeAppearanceProperty(
      duplicate.context,
      'Token binding: Stroke 1 width',
      (control) => control.value(),
    ),
    /Expected one property control/,
  );
  assert.equal(duplicate.chosen(), 2);
  assert.equal(duplicate.focus(), '');
});

test('missing and duplicate opacity readouts fail instead of reporting inferred unbound', async () => {
  for (const opacityReadouts of [0, 2] as const) {
    const surface = observationSurface({ opacityReadouts });
    await assert.rejects(
      observeAppearanceProperty(
        surface.context,
        'Token binding: Fill 1 opacity',
        (control) => control.value(),
      ),
      /property control|Ambiguous appearance property/,
    );
    assert.equal(surface.picker(), undefined);
  }
});

test('a missing stroke setting retires only the untouched input focus it entered before failure', async () => {
  const surface = observationSurface();
  await assert.rejects(
    observeAppearanceProperty(
      surface.context,
      'Token binding: Stroke 2 dash gap',
      (control) => control.value(),
    ),
    /property control/,
  );
  assert.equal(surface.chosen(), 2);
  assert.equal(surface.focus(), '');
  assert.deepEqual(surface.calls, ['click:Stroke 2 opacity', 'press:Escape']);
});

test('fresh embedded driver references still identify the same owned DOM picker', async () => {
  const surface = observationSurface({ freshReferences: true });
  assert.equal(
    await observeAppearanceProperty(
      surface.context,
      'Token binding: Fill 1 opacity',
      (control) => control.value(),
    ),
    'unbound',
  );
  assert.equal(surface.picker(), undefined);
  assert.deepEqual(surface.calls, ['click:Fill 1 color', 'press:Escape']);
});

test('a genuinely replaced picker is never dismissed as our old picker', async () => {
  const surface = observationSurface({ freshReferences: true });
  await assert.rejects(
    observeAppearanceProperty(
      surface.context,
      'Token binding: Fill 1 opacity',
      async (control) => {
        const value = await control.value();
        surface.replacePicker();
        return value;
      },
    ),
    /helper-owned Color picker was replaced/,
  );
  assert.equal(surface.picker(), 'matching');
  assert.deepEqual(surface.calls, ['click:Fill 1 color']);
});
