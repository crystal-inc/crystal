import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  createPropertyControl,
  type PropertyControlInput,
} from '../../../harness/editor/properties.ts';

function recordingInput(calls: string[] = []): PropertyControlInput {
  return {
    async clickControl() {
      calls.push('click');
    },
    keyboard: {
      async press(chord) {
        calls.push(`press:${chord}`);
      },
      async pressSequence(chords, options) {
        calls.push(`sequence:${chords.join('|')}@${options.intervalMs}`);
      },
      async type(value) {
        calls.push(`type:${value}`);
      },
    },
  };
}

test('property reads the visible value through its accessible name', async () => {
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        selectors.push(selector);
        return [
          {
            async getValue() {
              return '42';
            },
          },
        ];
      },
    },
    false,
  );

  const opacity = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Opacity',
  );
  assert.equal(await opacity.value(), '42');
  // Validated once at creation, re-queried on every read.
  assert.deepEqual(selectors, ['aria/Opacity', 'aria/Opacity']);
});

test('property creation waits for a control that is still materializing', async () => {
  let lookups = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(selector, 'aria/Opacity');
        lookups += 1;
        return lookups === 1
          ? []
          : [
              {
                async getValue() {
                  return '75';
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

  const opacity = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Opacity',
  );

  assert.equal(await opacity.value(), '75');
  assert.equal(lookups, 3);
});

test('property activation re-resolves a control after a stale element error', async () => {
  let activations = 0;
  let lookups = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(selector, 'aria/Opacity');
        lookups += 1;
        return [
          {
            elementId: `opacity-${lookups}`,
            async getValue() {
              return '75';
            },
          },
        ];
      },
    },
    false,
  );
  const input = recordingInput();
  input.clickControl = async () => {
    activations += 1;
    if (activations === 1) throw new Error('stale element reference');
  };
  const opacity = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    'Opacity',
  );

  await opacity.click();

  assert.equal(activations, 2);
  assert.equal(lookups, 3);
});

test('Mac2 reads the DOM control value through the native page side-channel', async () => {
  const selectors: string[] = [];
  const names: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        selectors.push(selector);
        return [
          {
            async getValue() {
              throw new Error('Mac2 AX value is not the DOM control value');
            },
          },
        ];
      },
      async glazeReadAccessibleControlValue(name: string) {
        names.push(name);
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: name,
          value: 'Inter',
        };
      },
    },
    false,
  );

  const fontFamily = await createPropertyControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    recordingInput(),
    'Font family',
  );

  assert.equal(await fontFamily.value(), 'Inter');
  assert.deepEqual(selectors, [
    "-ios predicate string:title == 'Font family'",
    "-ios predicate string:title == 'Font family'",
  ]);
  assert.deepEqual(names, ['Font family', 'Font family']);
});

test('Mac2 activates property controls within the visible Inspector viewport', async () => {
  const property = { elementId: 'property-control' } as WebdriverIO.Element;
  const inspector = { elementId: 'inspector' } as WebdriverIO.Element;
  const activations: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector.includes("title == 'Opacity'")) return [property];
        if (selector.includes("title == 'Inspector'")) return [inspector];
        return [];
      },
      async glazeReadAccessibleControlValue(name: string) {
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: name,
          value: '100',
        };
      },
    },
    false,
  );

  const opacity = await createPropertyControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    {
      async clickControl(element, options) {
        activations.push({ element, options });
      },
      keyboard: recordingInput().keyboard,
    },
    'Opacity',
  );

  await opacity.click();

  // `click()` only activates the control, so it asks for the Inspector as its
  // scroll container and nothing more. Asking for focus would claim something a
  // button-like control does not need — `setValue`, which types, asks for it.
  assert.deepEqual(activations, [
    { element: property, options: { scrollContainer: inspector } },
  ]);
});

test('a property edit asks to hold focus; opening a chooser does not', async () => {
  // Typing follows an edit, and naming a control activates a web input without
  // focusing it — so the edit says why it must be aimed at. Opening a chooser
  // says nothing, because a click never leaves a button holding focus and
  // claiming otherwise would make it fail when the rect cannot be reached.
  const activations: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        const match = /title == '(.+)'/.exec(selector);
        const name = match?.[1];
        if (name === 'Inspector') return [{ elementId: 'inspector' }];
        if (name === 'Opacity' || name === 'Solid') {
          return [
            {
              elementId: `control:${name}`,
              async getTagName() {
                return name === 'Opacity' ? 'input' : 'button';
              },
              async getValue() {
                return '100';
              },
            },
          ];
        }
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        while (!(await condition())) {}
        return true;
      },
      async glazeReadAccessibleControlValue() {
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: 'Opacity',
          value: '100',
        };
      },
    },
    false,
  );

  const input = recordingInput();
  input.clickControl = async (_element, options) => {
    activations.push(options);
  };
  const opacity = await createPropertyControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
    'Opacity',
  );

  await opacity.chooseOption('Solid');

  assert.deepEqual(activations, [
    // opening the chooser: activation only, inside the Inspector
    { scrollContainer: { elementId: 'inspector' } },
    // the option itself: portalled out of the Inspector, so no container
    undefined,
  ]);
});

test('property rejects an ambiguous accessible name', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getTagName() {
              return 'input';
            },
            async getValue() {
              return '1';
            },
          },
          {
            async getTagName() {
              return 'button';
            },
            async getValue() {
              return '2';
            },
          },
        ];
      },
    },
    false,
  );

  await assert.rejects(
    createPropertyControl(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      recordingInput(),
      'Opacity',
    ),
    /Expected one property control "Opacity", found 2/,
  );
});

test('property ignores a same-named static label on web', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getTagName() {
              return 'span';
            },
            async getAttribute() {
              return null;
            },
            async getValue() {
              return '';
            },
          },
          {
            async getTagName() {
              return 'input';
            },
            async getValue() {
              return '37';
            },
          },
        ];
      },
    },
    false,
  );

  const spacing = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Paragraph spacing',
  );

  assert.equal(await spacing.value(), '37');
});

test('property rejects an empty accessible name', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [];
      },
    },
    false,
  );
  await assert.rejects(
    createPropertyControl(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      recordingInput(),
      '   ',
    ),
    /Property accessible name cannot be empty/,
  );
});

test('waitForValue polls the visible value until it matches', async () => {
  let current = '10';
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getValue() {
              return current;
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), false);
        current = '20';
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const opacity = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Opacity',
  );
  await opacity.waitForValue('20');
});

test('setNumber edits the visible property through ordinary input actions', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getValue() {
              return '16';
            },
          },
        ];
      },
    },
    false,
  );
  const calls: string[] = [];
  const size = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'Size',
  );

  await size.setNumber(30);

  assert.deepEqual(calls, ['click', 'press:Meta+a', 'type:30', 'press:Enter']);
});

test('setValue preserves unit-bearing text through ordinary input actions', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getValue() {
              return 'Auto';
            },
          },
        ];
      },
    },
    false,
  );
  const calls: string[] = [];
  const lineHeight = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'Line height',
  );

  await lineHeight.setValue('100%');

  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'type:100%',
    'press:Enter',
  ]);
});

test('Mac2 waits for the editable control to own focus before replacing its value', async () => {
  let focused = false;
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getAttribute(name: string) {
              assert.equal(name, 'focused');
              return focused ? 'true' : 'false';
            },
          },
        ];
      },
      async glazeReadAccessibleControlValue(name: string) {
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: name,
          value: '1',
        };
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), false);
        focused = true;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const calls: string[] = [];
  const width = await createPropertyControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    recordingInput(calls),
    'Stroke 1 width',
  );

  await width.setNumber(5);

  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'type:5',
    'press:Enter',
  ]);
});

test('click activates a button-like property without keyboard editing', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getValue() {
              return 'not-selected';
            },
          },
        ];
      },
    },
    false,
  );
  const calls: string[] = [];
  const alignment = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'Horizontal alignment: center',
  );

  await alignment.click();

  assert.deepEqual(calls, ['click']);
});

test('chooseOption can filter a long picker before activating its visible option', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === 'aria/Font family') {
          return [
            {
              async getTagName() {
                return 'input';
              },
              async getValue() {
                return 'Inter';
              },
            },
          ];
        }
        if (selector === 'aria/Lobster') {
          return [{}];
        }
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const calls: string[] = [];
  const fontFamily = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'Font family',
  );

  await fontFamily.chooseOption('Lobster', { filter: true });

  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'type:Lobster',
    'click',
  ]);
});

test('setNumber rejects non-finite values before activating the control', async () => {
  _setGlobal(
    'browser',
    {
      async $$() {
        return [
          {
            async getValue() {
              return '16';
            },
          },
        ];
      },
    },
    false,
  );
  const calls: string[] = [];
  const size = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'Size',
  );

  await assert.rejects(size.setNumber(Number.NaN), /finite/i);
  assert.deepEqual(calls, []);
});
