import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { noopInput } from '../core/input/_fakeInput.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import { createLayerActions } from '../../../harness/editor/layers.ts';
import { webNameSelector } from '../core/accessibility/_fakeAccessibility.ts';

interface FakeLayer {
  readonly name: string;
  readonly y: number;
  selected: boolean;
}

function layerElement(layer: FakeLayer): WebdriverIO.Element {
  return {
    elementId: `${layer.name}-${layer.y}`,
    async getAttribute(name: string) {
      assert.equal(name, 'selected');
      return String(layer.selected);
    },
    async getLocation(axis?: 'x' | 'y') {
      if (axis === 'y') return layer.y;
      if (axis === 'x') return 0;
      return { x: 0, y: layer.y };
    },
  } as WebdriverIO.Element;
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} selects only Main layers when Side has the same row name`, async () => {
    const selected = new Set<string>();
    const makeRow = (id: string) =>
      ({
        elementId: id,
        async getAttribute(name: string) {
          if (name === 'role') return 'treeitem';
          if (name === 'aria-level') return '1';
          if (name === 'aria-selected' || name === 'selected')
            return String(selected.has(id));
          return null;
        },
      }) as WebdriverIO.Element;
    const mainRow = makeRow('main-rectangle');
    const sideRow = makeRow('side-rectangle');
    const mainTree = {
      elementId: 'main-layers',
      async $$() {
        return [mainRow];
      },
    };
    const sideTree = {
      elementId: 'side-layers',
      async $$() {
        return [sideRow];
      },
    };
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          if (
            selector === webNameSelector('Main layers') ||
            selector.includes("title == 'Main layers'")
          )
            return [mainTree];
          if (
            selector === webNameSelector('Side layers') ||
            selector.includes("title == 'Side layers'")
          )
            return [sideTree];
          if (selector === '[role="tree"]') return [sideTree, mainTree];
          return [];
        },
        async waitUntil(condition: () => Promise<boolean>) {
          assert.equal(await condition(), true);
          return true;
        },
      },
      false,
    );
    const input = noopInput();
    const clicks: string[] = [];
    input.clickControl = async (row, options) => {
      assert.equal(row, mainRow);
      assert.equal(
        options?.scrollContainer,
        profile.id === 'macos-mac2' ? mainTree : undefined,
      );
      selected.add(row.elementId);
      clicks.push(row.elementId);
    };
    await createLayerActions(target, profile, input).selectLayerPath([
      'Rectangle 1',
    ]);
    assert.deepEqual(clicks, ['main-rectangle']);
    assert.equal(selected.has('side-rectangle'), false);
  });
}

test('web resolves a duplicate name only inside the requested parent subtree', async () => {
  let intendedChildMaterialized = false;
  const selected = new Set<string>();
  const element = (id: string, y: number, level: number) =>
    ({
      elementId: id,
      async getAttribute(attribute: string) {
        if (attribute === 'role') return 'treeitem';
        if (attribute === 'aria-level') return String(level);
        if (attribute === 'aria-selected') return String(selected.has(id));
        return null;
      },
      async getLocation(axis?: 'x' | 'y') {
        if (axis === 'y') return y;
        if (axis === 'x') return 0;
        return { x: 0, y };
      },
    }) as WebdriverIO.Element;
  const unrelatedChild = element('unrelated-child', 80, 2);
  const parent = element('parent', 200, 1);
  const intendedChild = element('intended-child', 228, 2);
  const laterParent = element('later-parent', 300, 1);
  const laterChild = element('later-child', 328, 2);
  const tree = {
    async $$(selector: string) {
      if (selector === webNameSelector('Parent')) return [parent];
      if (selector === '[role="treeitem"]')
        return [
          unrelatedChild,
          parent,
          ...(intendedChildMaterialized ? [intendedChild] : []),
          laterParent,
          laterChild,
        ];
      if (selector === webNameSelector('Repeated label'))
        return intendedChildMaterialized
          ? [unrelatedChild, intendedChild, laterChild]
          : [unrelatedChild, laterChild];
      return [];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector === webNameSelector('Main layers') ? [tree] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        throw new Error('Timed out waiting for test condition');
      },
    },
    false,
  );
  const clicked: string[] = [];
  const input = noopInput();
  input.clickControl = async (row) => {
    selected.add(row.elementId);
    clicked.push(row.elementId);
  };
  input.keyboard.press = async (chord) => {
    assert.equal(chord, 'ArrowRight');
    intendedChildMaterialized = true;
  };

  await createLayerActions(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
  ).selectLayerPath(['Parent', 'Repeated label']);

  assert.deepEqual(clicked, ['parent', 'intended-child']);
});

test('Mac2 resolves a duplicate child name relative to its preceding layer path', async () => {
  const parent: FakeLayer = {
    name: 'Instance',
    y: 200,
    selected: false,
  };
  const sourceChild: FakeLayer = {
    name: 'Repeated text',
    y: 80,
    selected: false,
  };
  const instanceChild: FakeLayer = {
    name: 'Repeated text',
    y: 228,
    selected: false,
  };
  const elements = new Map<FakeLayer, WebdriverIO.Element>([
    [parent, layerElement(parent)],
    [sourceChild, layerElement(sourceChild)],
    [instanceChild, layerElement(instanceChild)],
  ]);
  const byName = new Map<string, readonly FakeLayer[]>([
    [parent.name, [parent]],
    [sourceChild.name, [sourceChild, instanceChild]],
  ]);
  const tree = {
    async $$(selector: string) {
      const match = /title == '(.+)'/.exec(selector);
      if (match?.[1] === undefined) return [];
      return (byName.get(match[1]) ?? []).map((layer) => elements.get(layer));
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector.includes('Main layers')) return [tree];
        // Clicking a row names the panel as its scroll container, so a stub of
        // the layers panel has to contain one.
        if (selector.includes('Sidebar')) return [{ elementId: 'sidebar' }];
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
      async getElementRect(elementId: string) {
        const layer = [...elements].find(
          ([, element]) => element.elementId === elementId,
        )?.[0];
        if (layer === undefined) throw new Error('unknown fake layer');
        return { x: 100, y: layer.y, width: 200, height: 28 };
      },
    },
    false,
  );
  const clicked: FakeLayer[] = [];
  const boundsClicks: unknown[] = [];
  const pressed: string[] = [];
  const input = noopInput();
  input.clickControl = async (element) => {
    const layer = [...elements].find(
      ([, candidate]) => candidate === element,
    )?.[0];
    if (layer === undefined) throw new Error('unknown fake layer');
    layer.selected = true;
    clicked.push(layer);
  };
  input.clickBounds = async (bounds, options) => {
    boundsClicks.push({ bounds, options });
  };
  input.keyboard.press = async (chord) => {
    pressed.push(chord);
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
  ).selectLayerPath([parent.name, instanceChild.name]);

  assert.deepEqual(clicked, [parent, instanceChild]);
  assert.equal(boundsClicks.length, 0);
  assert.deepEqual(pressed, []);
});

test('macOS Embedded resolves a repeated instance child relative to its parent row', async () => {
  const selected = new Set<string>();
  const element = (id: string, y: number, level: number) =>
    ({
      elementId: id,
      async getAttribute(attribute: string) {
        if (attribute === 'role') return 'treeitem';
        if (attribute === 'aria-level') return String(level);
        if (attribute === 'aria-selected') return String(selected.has(id));
        return null;
      },
      async getLocation(axis?: 'x' | 'y') {
        if (axis === 'y') return y;
        if (axis === 'x') return 0;
        return { x: 0, y };
      },
    }) as WebdriverIO.Element;
  const sourceChild = element('source-child', 80, 2);
  const parent = element('instance', 200, 1);
  const instanceChild = element('instance-child', 228, 2);
  const tree = {
    async $$(selector: string) {
      if (selector === webNameSelector('Instance')) return [parent];
      if (selector === webNameSelector('Repeated label'))
        return [sourceChild, instanceChild];
      return [];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector === webNameSelector('Main layers') ? [tree] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const clicked: string[] = [];
  const input = noopInput();
  input.clickControl = async (row) => {
    selected.add(row.elementId);
    clicked.push(row.elementId);
  };
  input.keyboard.press = async () => {
    throw new Error('already materialized child must not expand its parent');
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
  ).selectLayerPath(['Instance', 'Repeated label']);

  assert.deepEqual(clicked, ['instance', 'instance-child']);
});

test('macOS Embedded expands a focused collapsed layer through its tree semantics', async () => {
  let childMaterialized = false;
  const selected = new Set<string>();
  const parent = {
    elementId: 'parent',
    async getAttribute(name: string) {
      if (name === 'role') return 'treeitem';
      if (name === 'aria-level') return '1';
      if (name === 'aria-selected') return String(selected.has('Parent'));
      return null;
    },
    async execute() {
      return JSON.stringify({ x: 20, y: 100, width: 200, height: 28 });
    },
    async getLocation(axis?: 'x' | 'y') {
      if (axis === 'y') return 100;
      if (axis === 'x') return 20;
      return { x: 20, y: 100 };
    },
  } as unknown as WebdriverIO.Element;
  const child = {
    elementId: 'child',
    async getAttribute(name: string) {
      if (name === 'role') return 'treeitem';
      if (name === 'aria-level') return '2';
      if (name === 'aria-selected') return String(selected.has('Child'));
      return null;
    },
    async getLocation(axis?: 'x' | 'y') {
      if (axis === 'y') return 128;
      if (axis === 'x') return 20;
      return { x: 20, y: 128 };
    },
  } as WebdriverIO.Element;
  const tree = {
    async $$(selector: string) {
      if (selector === webNameSelector('Parent')) return [parent];
      if (selector === webNameSelector('Child'))
        return childMaterialized ? [child] : [];
      return [];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector === webNameSelector('Main layers') ? [tree] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        throw new Error('Timed out waiting for test condition');
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, 'parent');
        return { x: 20, y: 100, width: 200, height: 28 };
      },
    },
    false,
  );

  const calls: string[] = [];
  const input = noopInput();
  input.clickControl = async (element) => {
    if (element === parent) selected.add('Parent');
    if (element === child) selected.add('Child');
    calls.push(`click:${element.elementId}`);
  };
  input.clickBounds = async (_bounds, options) => {
    calls.push(`unexpected-bounds:${JSON.stringify(options)}`);
  };
  input.keyboard.press = async (chord) => {
    calls.push(`press:${chord}`);
    if (chord === 'ArrowRight') childMaterialized = true;
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
  ).selectLayerPath(['Parent', 'Child']);

  assert.deepEqual(calls, ['click:parent', 'press:ArrowRight', 'click:child']);
});

test('Mac2 retries a layer click when the first activation does not select it', async () => {
  const layer: FakeLayer = { name: 'Instance A', y: 200, selected: false };
  const row = layerElement(layer);
  const tree = {
    async $$() {
      return [row];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector.includes('Main layers')) return [tree];
        if (selector.includes('Sidebar')) return [{ elementId: 'sidebar' }];
        return [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  let activations = 0;
  const input = noopInput();
  input.clickControl = async () => {
    activations += 1;
    if (activations === 2) layer.selected = true;
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
  ).selectLayerPath([layer.name]);

  assert.equal(activations, 2);
});

test('macOS Embedded retries a swallowed layer-row activation once', async () => {
  let selected = false;
  const row = {
    elementId: 'instance-a',
    async getAttribute(name: string) {
      if (name === 'role') return 'treeitem';
      if (name === 'aria-level') return '1';
      if (name === 'aria-selected') return String(selected);
      return null;
    },
    async getLocation(axis?: 'x' | 'y') {
      if (axis === 'y') return 200;
      if (axis === 'x') return 20;
      return { x: 20, y: 200 };
    },
  } as WebdriverIO.Element;
  const tree = {
    async $$(selector: string) {
      return selector === webNameSelector('Instance A') ? [row] : [];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector === webNameSelector('Main layers') ? [tree] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        throw new Error('Timed out waiting for test condition');
      },
    },
    false,
  );
  let activations = 0;
  const input = noopInput();
  input.clickControl = async () => {
    activations += 1;
    if (activations === 2) selected = true;
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    input,
  ).selectLayerPath(['Instance A']);

  assert.equal(activations, 2);
});

test('adds a layer-tree row to the current selection with a real Shift click', async () => {
  const layer: FakeLayer = { name: 'Vertical frame', y: 200, selected: false };
  const row = layerElement(layer);
  const tree = {
    async $$() {
      return [row];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector.includes('Main layers') ? [tree] : [];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, row.elementId);
        return { x: 100, y: layer.y, width: 200, height: 28 };
      },
    },
    false,
  );
  const input = noopInput();
  const clicks: unknown[] = [];
  input.clickControl = async (element, options) => {
    clicks.push({ elementId: element.elementId, options });
    layer.selected = true;
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
  ).addLayerPathToSelection([layer.name]);

  // Scrolled into the layer tree first, then pressed with Shift held.
  assert.equal(clicks.length, 1);
  assert.deepEqual(
    (clicks[0] as { elementId: string; options: { whileHolding: unknown } })
      .elementId,
    row.elementId,
  );
  assert.deepEqual(
    (clicks[0] as { options: { whileHolding: unknown } }).options.whileHolding,
    ['Shift'],
  );
});

test('renames the selected logical layer through the visible Inspector UI', async () => {
  const selected = { name: 'Instance C' };
  let editing = false;
  const rename = {
    elementId: 'rename-selected-layer',
    async getText() {
      return selected.name;
    },
  } as WebdriverIO.Element;
  const inspector = { elementId: 'inspector' } as WebdriverIO.Element;
  const layerName = {
    elementId: 'node-name',
    async getValue() {
      return selected.name;
    },
    async isFocused() {
      return true;
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('Inspector')) return [inspector];
        if (selector === webNameSelector('Rename selected layer'))
          return [rename];
        if (selector === webNameSelector('Node name'))
          return editing ? [layerName] : [];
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
  const input = noopInput();
  input.clickControl = async (element, options) => {
    calls.push(
      `click:${element.elementId}@${options?.scrollContainer?.elementId ?? 'window'}`,
    );
    if (element === rename) editing = true;
  };
  input.keyboard.press = async (chord) => {
    calls.push(`press:${chord}`);
    if (chord === 'Backspace') selected.name = '';
    if (chord === 'Enter') {
      selected.name = 'Instance D';
      editing = false;
    }
  };
  input.keyboard.type = async (value) => {
    calls.push(`type:${value}`);
    selected.name = value;
  };

  await createLayerActions(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
  ).renameSelectedLayer('Instance D');

  assert.deepEqual(calls, [
    'click:rename-selected-layer@window',
    'click:node-name@window',
    'press:Meta+a',
    'type:Instance D',
    'press:Enter',
  ]);
});

test('Mac2 renames the selected layer through the visible Inspector UI', async () => {
  const selected = { name: 'Instance C' };
  let editing = false;
  const row = {
    elementId: 'selected-layer',
    async getAttribute(name: string) {
      assert.equal(name, 'title');
      return selected.name;
    },
  } as WebdriverIO.Element;
  const rename = {
    elementId: 'rename-selected-layer',
    async getText() {
      return 'Rename selected layer';
    },
  } as WebdriverIO.Element;
  const inspector = { elementId: 'inspector' } as WebdriverIO.Element;
  const nodeName = {
    elementId: 'node-name',
    async getAttribute(name: string) {
      assert.equal(name, 'focused');
      return 'true';
    },
  } as WebdriverIO.Element;
  const tree = {
    async $$(selector: string) {
      assert.equal(selector, '-ios predicate string:selected == 1');
      return [row];
    },
  };
  const canvas = {
    async $$(selector: string) {
      assert.equal(selector, '-ios predicate string:selected == 1');
      return [
        {
          elementId: 'selected-canvas-node',
          async getAttribute(name: string) {
            assert.equal(name, 'title');
            return selected.name;
          },
        },
      ];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector.includes("title == 'Main layers'")) return [tree];
        if (selector.includes("title == 'Canvas'")) return [canvas];
        if (selector.includes("title == 'Inspector'")) return [inspector];
        if (selector.includes("title == 'Rename selected layer'"))
          return [rename];
        if (selector.includes("title == 'Node name'"))
          return editing ? [nodeName] : [];
        return [];
      },
      async crystalReadAccessibleControlValue(name: string) {
        assert.equal(name, 'Node name');
        return {
          status: 'success',
          protocolVersion: 1,
          command: 'read_accessible_control_value',
          controlName: name,
          value: selected.name,
        };
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const calls: string[] = [];
  const input = noopInput();
  input.clickControl = async (element, options) => {
    calls.push(
      `click:${element.elementId}@${options?.scrollContainer?.elementId ?? 'window'}`,
    );
    if (element === rename) editing = true;
  };
  input.keyboard.press = async (chord) => {
    calls.push(`press:${chord}`);
    if (chord === 'Backspace') selected.name = '';
    if (chord === 'Enter') {
      selected.name = 'Instance D';
      editing = false;
    }
  };
  input.keyboard.type = async (value) => {
    calls.push(`type:${value}`);
    selected.name = value;
  };

  await createLayerActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    input,
  ).renameSelectedLayer('Instance D');

  assert.deepEqual(calls, [
    'click:rename-selected-layer@inspector',
    'click:node-name@inspector',
    'press:Meta+a',
    'press:Backspace',
    'type:Instance D',
    'press:Enter',
  ]);
});

test('waits for the Inspector name control to materialize after entering edit mode', async () => {
  const selected = { name: 'Instance C' };
  let layerNameMaterialized = false;
  let observedMissingLayerName = false;
  let editing = false;
  const rename = {
    elementId: 'rename-selected-layer',
    async getText() {
      return selected.name;
    },
  } as WebdriverIO.Element;
  const inspector = { elementId: 'inspector' } as WebdriverIO.Element;
  const layerName = {
    elementId: 'node-name',
    async getValue() {
      return selected.name;
    },
    async isFocused() {
      return true;
    },
  } as WebdriverIO.Element;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (selector === webNameSelector('Inspector')) return [inspector];
        if (selector === webNameSelector('Rename selected layer'))
          return editing ? [] : [rename];
        if (selector !== webNameSelector('Node name')) return [];
        if (!layerNameMaterialized) {
          observedMissingLayerName = true;
          return [];
        }
        return [layerName];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        if (await condition()) return true;
        assert.equal(observedMissingLayerName, true);
        layerNameMaterialized = true;
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const input = noopInput();
  input.clickControl = async (element) => {
    if (element === rename) editing = true;
  };
  input.keyboard.press = async (chord) => {
    if (chord === 'Backspace') selected.name = '';
    if (chord === 'Enter') {
      selected.name = 'Instance D';
      editing = false;
    }
  };
  input.keyboard.type = async (value) => {
    selected.name = value;
  };

  await createLayerActions(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
  ).renameSelectedLayer('Instance D');

  assert.equal(observedMissingLayerName, true);
});
