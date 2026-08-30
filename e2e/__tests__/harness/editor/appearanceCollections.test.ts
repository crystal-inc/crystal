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
