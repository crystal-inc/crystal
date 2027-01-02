import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal, browser } from '@wdio/globals';

import {
  isLabelledControlQuery,
  webNameSelector,
} from '../core/accessibility/_fakeAccessibility.ts';

import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  createPropertyControl,
  selectOptionByVisibleText,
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
      async type(value, options) {
        calls.push(
          options === undefined
            ? `type:${value}`
            : `type:${value}@${options.intervalMs}`,
        );
      },
    },
  };
}

function editableInput(calls: string[], initialValue: string) {
  let visibleValue = initialValue;
  let selectedAll = false;
  const input = recordingInput(calls);
  input.keyboard.press = async (chord) => {
    calls.push(`press:${chord}`);
    if (chord === 'Meta+a') selectedAll = true;
    if (chord === 'Backspace') {
      visibleValue = selectedAll ? '' : visibleValue.slice(0, -1);
      selectedAll = false;
    }
  };
  input.keyboard.type = async (value, options) => {
    calls.push(
      options === undefined
        ? `type:${value}`
        : `type:${value}@${options.intervalMs}`,
    );
    visibleValue = selectedAll ? value : `${visibleValue}${value}`;
    selectedAll = false;
  };
  return {
    input,
    value: () => visibleValue,
  } as const;
}

test('property reads the visible value through its accessible name', async () => {
  const selectors: string[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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
  assert.deepEqual(selectors, [
    webNameSelector('Opacity'),
    webNameSelector('Opacity'),
  ]);
});

test('property keeps live readable values when a control also reports its pressed state', async () => {
  for (const [name, before, after, pressed] of [
    ['Horizontal alignment: left', 'selected', 'not-selected', 'true'],
    ['Effect 1 details', 'Drop Shadow', 'Inner Shadow', 'false'],
    ['Size', '0', 'false', null],
  ] as const) {
    let value: string = before;
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          if (isLabelledControlQuery(selector)) return [];
          assert.equal(selector, webNameSelector(name));
          return [
            {
              async getAttribute(attribute: string) {
                if (attribute === 'aria-pressed') return pressed;
                if (attribute === 'value') return 'stale HTML attribute';
                return null;
              },
              async getValue() {
                return value;
              },
            },
          ];
        },
      },
      false,
    );

    const control = await createPropertyControl(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      recordingInput(),
      name,
    );
    assert.equal(await control.value(), before, name);
    value = after;
    assert.equal(
      await control.value(),
      after,
      `${name} after a live value update`,
    );
  }
});

test('property reads a checkbox through its selected state, not its constant value', async () => {
  let selected = true;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getAttribute(name: string) {
              return name === 'type' ? 'checkbox' : null;
            },
            async getValue() {
              return 'on';
            },
            async isSelected() {
              return selected;
            },
          },
        ];
      },
    },
    false,
  );

  const clip = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Clip content',
  );
  assert.equal(await clip.value(), 'true');
  selected = false;
  assert.equal(await clip.value(), 'false');
});

test('property reads a toggle button through aria-pressed', async () => {
  let pressed = false;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getAttribute(name: string) {
              if (name === 'aria-pressed') return String(pressed);
              return null;
            },
            async getValue() {
              return '';
            },
          },
        ];
      },
    },
    false,
  );

  const absolute = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Absolute position',
  );
  assert.equal(await absolute.value(), 'false');
  pressed = true;
  assert.equal(await absolute.value(), 'true');
});

test('property exposes the semantic enabled state of its accessible control', async () => {
  let enabled = false;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return '42';
            },
            async isEnabled() {
              return enabled;
            },
          },
        ];
      },
      async execute() {
        return !enabled;
      },
    },
    false,
  );

  const width = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Width',
  );
  assert.equal(await width.enabled(), false);
  enabled = true;
  assert.equal(await width.enabled(), true);
});

test('property creation waits for a control that is still materializing', async () => {
  let lookups = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        assert.equal(selector, webNameSelector('Opacity'));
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
        if (isLabelledControlQuery(selector)) return [];
        assert.equal(selector, webNameSelector('Opacity'));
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
        if (isLabelledControlQuery(selector)) return [];
        selectors.push(selector);
        return [
          {
            async getValue() {
              throw new Error('Mac2 AX value is not the DOM control value');
            },
          },
        ];
      },
      async crystalReadAccessibleControlValue(name: string) {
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
        if (isLabelledControlQuery(selector)) return [];
        if (selector.includes("title == 'Opacity'")) return [property];
        if (selector.includes("title == 'Inspector'")) return [inspector];
        return [];
      },
      async crystalReadAccessibleControlValue(name: string) {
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
  // button-like control does not need: `setValue`, which types, asks for it.
  assert.deepEqual(activations, [
    { element: property, options: { scrollContainer: inspector } },
  ]);
});

test('a property edit asks to hold focus; opening a chooser does not', async () => {
  // Typing follows an edit, and naming a control activates a web input without
  // focusing it, so the edit says why it must be aimed at. Opening a chooser
  // says nothing, because a click never leaves a button holding focus and
  // claiming otherwise would make it fail when the rect cannot be reached.
  const activations: unknown[] = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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
              async getAttribute(attribute: string) {
                assert.notEqual(
                  attribute,
                  'aria-selected',
                  'Mac2 must not request web-only ARIA state',
                );
                return null;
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
        while (!(await condition())) {
          // Ask again.
        }
        return true;
      },
      async crystalReadAccessibleControlValue() {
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

test('chooseOption selects a native select by value without opening a popup', async () => {
  let visibleValue = 'true';
  const selected: string[] = [];
  const control = {
    elementId: 'visibility-value',
    async getTagName() {
      return 'select';
    },
    async getAttribute(name: string) {
      return name === 'role' ? null : null;
    },
    async getValue() {
      return visibleValue;
    },
    async selectByAttribute(attribute: string, value: string) {
      assert.equal(attribute, 'value');
      selected.push(value);
      visibleValue = value;
    },
  } as unknown as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Value')) return [control];
        return [];
      },
    },
    false,
  );

  const calls: string[] = [];
  const value = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(calls),
    'Value',
  );

  await value.chooseOption('false');

  assert.deepEqual(selected, ['false']);
  assert.deepEqual(calls, []);
  assert.equal(await value.value(), 'false');
});

test('chooses the semantic option when its name also exists in the scene and Layers', async () => {
  const trigger = {
    elementId: 'variant-trigger',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      return name === 'role' ? 'combobox' : null;
    },
    async getValue() {
      return 'default';
    },
  } as unknown as WebdriverIO.Element;
  const sceneNode = {
    elementId: 'scene-compact',
    async getTagName() {
      return 'div';
    },
    async getAttribute(name: string) {
      return name === 'role' ? 'treeitem' : null;
    },
  } as WebdriverIO.Element;
  const layerRow = {
    elementId: 'layer-compact',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      return name === 'role' ? 'treeitem' : null;
    },
  } as WebdriverIO.Element;
  const option = {
    elementId: 'option-compact',
    async getTagName() {
      return 'button';
    },
    async getAttribute(_name: string) {
      return null;
    },
    async getText() {
      return 'Compact';
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Variant')) return [trigger];
        if (selector === webNameSelector('Compact'))
          return [sceneNode, layerRow, option];
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const activated: string[] = [];
  const input = recordingInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
  };

  const variant = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    'Variant',
  );
  await variant.chooseOption('Compact');

  assert.deepEqual(activated, ['variant-trigger', 'option-compact']);
});

test('falls back to the visible label of a semantic option when the web aria locator omits it', async () => {
  const trigger = {
    elementId: 'variant-trigger',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      return name === 'role' ? 'combobox' : null;
    },
    async getValue() {
      return 'default';
    },
  } as WebdriverIO.Element;
  const staticLabel = {
    elementId: 'static-compact',
    async getTagName() {
      return 'span';
    },
    async getAttribute() {
      return null;
    },
  } as unknown as WebdriverIO.Element;
  const option = {
    elementId: 'option-compact',
    async getText() {
      return 'Compact';
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Variant')) return [trigger];
        if (selector === webNameSelector('Compact')) return [staticLabel];
        if (selector.includes('[role="option"]')) return [option];
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const activated: string[] = [];
  const input = recordingInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
  };

  const variant = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    'Variant',
  );
  await variant.chooseOption('Compact');

  assert.deepEqual(activated, ['variant-trigger', 'option-compact']);
});

test('chooseOption does not toggle an embedded multiselect option twice when its menu stays open', async () => {
  let expanded = true;
  const trigger = {
    elementId: 'themes-trigger',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      if (name === 'role') return 'combobox';
      if (name === 'aria-expanded') return String(expanded);
      return null;
    },
    async getValue() {
      return '';
    },
  } as WebdriverIO.Element;
  const option = {
    elementId: 'option-first',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      return name === 'role' ? 'option' : null;
    },
    async getText() {
      return 'First';
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Active themes')) return [trigger];
        if (selector === webNameSelector('First')) return [option];
        return [];
      },
      async execute() {
        return true;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );

  const activated: string[] = [];
  const input = recordingInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
    expanded = true;
  };

  const themes = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
    'Active themes',
  );
  await themes.chooseOption('First');

  assert.deepEqual(activated, ['themes-trigger', 'option-first']);
});

test('chooseOption retries an unselected embedded option when the popup closes without changing the control', async () => {
  let expanded = false;
  let value = 'auto-height';
  let optionActivations = 0;
  const trigger = {
    elementId: 'resize-trigger',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      if (name === 'role') return 'combobox';
      if (name === 'aria-expanded') return String(expanded);
      return null;
    },
    async getValue() {
      return value;
    },
  } as WebdriverIO.Element;
  const option = {
    elementId: 'option-fixed',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      if (name === 'role') return 'option';
      if (name === 'aria-selected') return 'false';
      return null;
    },
    async getText() {
      return 'Fixed size';
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Text resize')) return [trigger];
        if (selector === webNameSelector('Fixed size')) {
          return expanded ? [option] : [];
        }
        return [];
      },
      async execute() {
        return false;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        throw new Error('fake timeout');
      },
    },
    false,
  );

  const activated: string[] = [];
  const input = recordingInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
    if (element.elementId === trigger.elementId) expanded = true;
    if (element.elementId === option.elementId) {
      optionActivations += 1;
      expanded = false;
      if (optionActivations === 2) value = 'fixed';
    }
  };

  const resize = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
    'Text resize',
  );
  await resize.chooseOption('Fixed size');

  assert.deepEqual(activated, [
    'resize-trigger',
    'option-fixed',
    'resize-trigger',
    'option-fixed',
  ]);
  assert.equal(await resize.value(), 'fixed');
});

test('chooseOption falls back to a DOM activation after two swallowed embedded option presses', async () => {
  let expanded = false;
  let value = 'auto-height';
  let directActivations = 0;
  const trigger = {
    elementId: 'resize-trigger',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      if (name === 'role') return 'combobox';
      if (name === 'aria-expanded') return String(expanded);
      return null;
    },
    async getValue() {
      return value;
    },
  } as WebdriverIO.Element;
  const option = {
    elementId: 'option-fixed',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      if (name === 'role') return 'option';
      if (name === 'aria-selected') return 'false';
      return null;
    },
    async getText() {
      return 'Fixed size';
    },
    closest() {
      return null;
    },
    click() {
      directActivations += 1;
      expanded = false;
      value = 'fixed';
    },
  } as unknown as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Text resize')) return [trigger];
        if (selector === webNameSelector('Fixed size')) {
          return expanded ? [option] : [];
        }
        return [];
      },
      async execute(
        callback: (...args: unknown[]) => unknown,
        ...args: unknown[]
      ) {
        return callback(...args);
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        throw new Error('fake timeout');
      },
    },
    false,
  );

  const activated: string[] = [];
  const input = recordingInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
    if (element.elementId === trigger.elementId) expanded = true;
    if (element.elementId === option.elementId) expanded = false;
  };

  const resize = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
    'Text resize',
  );
  await resize.chooseOption('Fixed size');

  assert.deepEqual(activated, [
    'resize-trigger',
    'option-fixed',
    'resize-trigger',
    'option-fixed',
    'resize-trigger',
  ]);
  assert.equal(directActivations, 1);
  assert.equal(await resize.value(), 'fixed');
});

test('chooseOption retries swallowed macOS embedded chooser and option activations once', async () => {
  let expanded = false;
  const trigger = {
    elementId: 'variant-trigger',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      if (name === 'role') return 'combobox';
      if (name === 'aria-expanded') return String(expanded);
      return null;
    },
    async getValue() {
      return 'default';
    },
  } as WebdriverIO.Element;
  const option = {
    elementId: 'option-compact',
    async getTagName() {
      return 'button';
    },
    async getAttribute(name: string) {
      return name === 'role' ? 'option' : null;
    },
    async getText() {
      return 'Compact';
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Variant')) return [trigger];
        if (selector === webNameSelector('Compact')) {
          return expanded ? [option] : [];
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

  const activated: string[] = [];
  let triggerActivations = 0;
  let optionActivations = 0;
  const input = recordingInput();
  input.clickControl = async (element) => {
    activated.push(element.elementId);
    if (element.elementId === trigger.elementId) {
      triggerActivations += 1;
      expanded = triggerActivations === 2;
    }
    if (element.elementId === option.elementId) {
      optionActivations += 1;
      expanded = optionActivations < 2;
    }
  };

  const variant = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
    'Variant',
  );
  await variant.chooseOption('Compact');

  assert.deepEqual(activated, [
    'variant-trigger',
    'variant-trigger',
    'option-compact',
    'option-compact',
  ]);
});

test('property rejects an ambiguous accessible name', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getTagName() {
              return 'input';
            },
            async getAttribute() {
              return null;
            },
            async getValue() {
              return '1';
            },
          },
          {
            async getTagName() {
              return 'button';
            },
            async getAttribute() {
              return null;
            },
            async getValue() {
              return '2';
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
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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
            async getAttribute() {
              return null;
            },
            async getValue() {
              return '37';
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

  const spacing = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingInput(),
    'Paragraph spacing',
  );

  assert.equal(await spacing.value(), '37');
});

test('embedded property lookup shares the web-ARIA control filtering', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getTagName() {
              return 'span';
            },
            async getAttribute() {
              return null;
            },
          },
          {
            async getTagName() {
              return 'input';
            },
            async getAttribute() {
              return null;
            },
            async getValue() {
              return 'false';
            },
          },
        ];
      },
    },
    false,
  );

  const clipContent = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    recordingInput(),
    'Clip content',
  );

  assert.equal(await clipContent.value(), 'false');
});

test('property rejects an empty accessible name', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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
  const calls: string[] = [];
  const editable = editableInput(calls, '16');
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return editable.value();
            },
            async isFocused() {
              return true;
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
  const size = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    editable.input,
    'Size',
  );

  await size.setNumber(30);

  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'type:30@24',
    'press:Enter',
  ]);
});

test('typeValue replaces the text without pressing Enter', async () => {
  const calls: string[] = [];
  const editable = editableInput(calls, 'old');
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return editable.value();
            },
            async isFocused() {
              return true;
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
  const name = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    editable.input,
    'Name',
  );

  await name.typeValue('color.primary');

  assert.deepEqual(calls, ['click', 'press:Meta+a', 'type:color.primary@24']);
});

test('setValue preserves unit-bearing text through ordinary input actions', async () => {
  const calls: string[] = [];
  const editable = editableInput(calls, 'Auto');
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return editable.value();
            },
            async isFocused() {
              return true;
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
  const lineHeight = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    editable.input,
    'Line height',
  );

  await lineHeight.setValue('100%');

  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'type:100%@24',
    'press:Enter',
  ]);
});

test('a property edit reactivates the control when the first click loses focus', async () => {
  let focused = false;
  let activations = 0;
  const calls: string[] = [];
  const editable = editableInput(calls, '4');
  editable.input.clickControl = async () => {
    calls.push('click');
    activations += 1;
    focused = activations > 1;
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return editable.value();
            },
            async isFocused() {
              return focused;
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('condition did not become true');
      },
    },
    false,
  );
  const radius = await createPropertyControl(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    editable.input,
    'Effect 1 radius',
  );

  await radius.setNumber(8);

  assert.deepEqual(calls, [
    'click',
    'click',
    'press:Meta+a',
    'type:8@24',
    'press:Enter',
  ]);
});

test('Mac2 waits for the editable control to own focus before replacing its value', async () => {
  let focused = false;
  const calls: string[] = [];
  const editable = editableInput(calls, '1');
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getAttribute(name: string) {
              assert.equal(name, 'focused');
              return focused ? 'true' : 'false';
            },
          },
        ];
      },
      async crystalReadAccessibleControlValue(name: string) {
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: name,
          value: editable.value(),
        };
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        focused = true;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const width = await createPropertyControl(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    editable.input,
    'Stroke 1 width',
  );

  await width.setNumber(5);

  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'press:Backspace',
    'type:5@24',
    'press:Enter',
  ]);
});

test('Embedded waits for native pointer focus before replacing a DOM value', async () => {
  let focused = false;
  let focusReads = 0;
  const calls: string[] = [];
  const editable = editableInput(calls, 'Content');
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return editable.value();
            },
            async isFocused() {
              focusReads += 1;
              return focused;
            },
          },
        ];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        focused = true;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const name = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    editable.input,
    'Node name',
  );

  await name.setValue('Pinned Content');

  assert.equal(focusReads > 0, true);
  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'press:Backspace',
    'type:Pinned Content@24',
    'press:Enter',
  ]);
});

test('value replacement clears the visible remainder when select-all is ignored', async () => {
  let visible = 'Content';
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
        return [
          {
            async getValue() {
              return visible;
            },
            async isFocused() {
              return true;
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

  const calls: string[] = [];
  const input = recordingInput(calls);
  input.keyboard.press = async (chord) => {
    calls.push(`press:${chord}`);
    if (chord === 'Backspace') visible = visible.slice(0, -1);
  };
  input.keyboard.pressSequence = async (chords, options) => {
    calls.push(`sequence:${chords.join('|')}@${options.intervalMs}`);
    for (const chord of chords) {
      if (chord === 'Backspace') visible = visible.slice(0, -1);
    }
  };
  input.keyboard.type = async (value, options) => {
    calls.push(
      options === undefined
        ? `type:${value}`
        : `type:${value}@${options.intervalMs}`,
    );
    visible += value;
  };

  const name = await createPropertyControl(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
    'Node name',
  );
  await name.setValue('Pinned Content');

  assert.equal(visible, 'Pinned Content');
  assert.deepEqual(calls, [
    'click',
    'press:Meta+a',
    'press:Backspace',
    'sequence:ArrowRight|ArrowRight|ArrowRight|ArrowRight|ArrowRight|ArrowRight|Backspace|Backspace|Backspace|Backspace|Backspace|Backspace@24',
    'type:Pinned Content@24',
    'press:Enter',
  ]);
});

test('click activates a button-like property without keyboard editing', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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
        if (isLabelledControlQuery(selector)) return [];
        if (selector === webNameSelector('Font family')) {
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
        if (selector === webNameSelector('Lobster')) {
          return [
            {
              async getTagName() {
                return 'button';
              },
              async getAttribute() {
                return null;
              },
            },
          ];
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

  assert.deepEqual(calls, ['click', 'press:Meta+a', 'type:Lobster', 'click']);
});

test('setNumber rejects non-finite values before activating the control', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (isLabelledControlQuery(selector)) return [];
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

test('visible native select labels reuse verified selection without dispatching a change when it took', async () => {
  const calls: string[] = [];
  let value = 'view';
  _setGlobal(
    'browser',
    {
      async execute() {
        calls.push('read-option');
        return 'edit';
      },
    },
    false,
  );
  await selectOptionByVisibleText(
    {
      async getValue() {
        return value;
      },
      async selectByAttribute(attribute, next) {
        calls.push(`select:${attribute}:${next}`);
        value = String(next);
      },
    },
    'Can edit',
  );
  assert.equal(value, 'edit');
  assert.deepEqual(calls, ['read-option', 'select:value:edit']);
});

test('ineffective native option clicks use the supplied driver for readback fallback, never another browser', async () => {
  const calls: string[] = [];
  let value = 'view';
  _setGlobal(
    'browser',
    {
      async execute(_script: unknown, ...args: unknown[]) {
        if (args[1] === 'Can edit') {
          calls.push('read-option');
          return 'edit';
        }
        assert.equal(args[1], 'edit');
        calls.push('change');
        value = 'edit';
      },
    },
    false,
  );
  // Capture this driver's bound command, then replace the global browser with
  // a different actor. Secondary Teams Chrome sessions must retain their owner.
  const driver = { execute: browser.execute };
  _setGlobal(
    'browser',
    {
      async execute() {
        throw new Error('Wrong actor browser');
      },
    },
    false,
  );
  await selectOptionByVisibleText(
    {
      async getValue() {
        return value;
      },
      async selectByAttribute(attribute, next) {
        calls.push(`select:${attribute}:${next}`);
      },
    },
    'Can edit',
    driver,
  );
  assert.equal(value, 'edit');
  assert.deepEqual(calls, ['read-option', 'select:value:edit', 'change']);
});
