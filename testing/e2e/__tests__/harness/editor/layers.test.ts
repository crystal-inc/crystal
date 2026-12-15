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

import { layerWindowFixture, uiRow, uiRoots } from './_layerWindowFixture.ts';
import {
  ResolutionError,
  resolveLayerPath,
} from '../../../harness/editor/layerPath.ts';
import { createLayerViewport } from '../../../harness/editor/layerViewport.ts';

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} returns the scroll and align observations without redundant reads`, async () => {
    const f = layerWindowFixture(uiRoots(35), { profile });
    const viewport = createLayerViewport(target, profile);
    const scrolled = await viewport.scrollTo(330);
    assert.equal(scrolled.rows[0]?.position, 12);
    assert.equal(f.transports.length, 1);
    const aligned = await viewport.align(13);
    assert.equal(aligned.rows[0]?.position, 13);
    assert.equal(f.transports.length, 2);
    f.state.rows[12]!.name = 'Changed after the previous observation';
    assert.equal(
      (await viewport.readWindow()).rows[0]?.name,
      'Changed after the previous observation',
    );
    assert.equal(
      f.transports.length,
      3,
      'a later read is fresh, never a retained snapshot',
    );
  });

  test(`${profile.id} waits for the first virtual row after scrolling back to the beginning`, async () => {
    const f = layerWindowFixture(uiRoots(62), { profile, height: 654 });
    f.state.top = 600;
    // Scroll metrics update synchronously; the scroll event that changes the
    // virtualizer's mounted range is delivered in a later rendering turn.
    f.state.mountedTop = 600;
    const wait = f.driver.waitUntil.bind(f.driver);
    let observedPendingMount = false;
    f.driver.waitUntil = (condition, options) =>
      wait(async () => {
        const matched = await condition();
        if (!matched && !observedPendingMount) {
          const pending = f.read();
          assert.equal(pending.scrollTop, 0);
          assert.equal(pending.rows[0]?.position, 5);
          assert.equal(pending.rows.length, 17);
          assert.deepEqual(f.clicks, []);
          observedPendingMount = true;
          f.state.mountedTop = null;
          f.state.generation++;
        }
        return matched;
      }, options);
    const viewport = createLayerViewport(target, profile);
    const window = await viewport.scrollTo(0);
    assert.equal(window.scrollTop, 0);
    assert.equal(window.rows[0]?.position, 1);
    assert.equal(observedPendingMount, true);
    assert.deepEqual(f.clicks, []);
  });

  test(`${profile.id} refuses input when the first virtual row never materializes`, async () => {
    const f = layerWindowFixture(uiRoots(62), { profile, height: 654 });
    f.state.top = 600;
    f.state.mountedTop = 600;
    await assert.rejects(
      () =>
        createLayerActions(target, profile, f.input).addLayerPathToSelection([
          'Root 39',
        ]),
      /first visible Main layers row after scrolling to zero/,
    );
    assert.deepEqual(f.clicks, []);
    assert.deepEqual(f.physicalClicks, []);
  });

  test(`${profile.id} finds and physically selects a virtualized row outside the first viewport`, async () => {
    const f = layerWindowFixture(uiRoots(35), { profile });
    await createLayerActions(target, profile, f.input).selectLayerPath([
      'Root 35',
    ]);
    assert.deepEqual(f.clicks, ['Root 35']);
    assert.equal(f.state.rows[34]?.selected, true);
    assert.equal(
      f.state.decoyReads,
      0,
      'does not enter Canvas scene or Side layers',
    );
    assert.ok(
      f.transports.every(
        (kind) =>
          kind === (profile.id === 'macos-mac2' ? 'native-command' : 'execute'),
      ),
    );
  });

  test(`${profile.id} expands a collapsed ancestor through disclosure without selecting it`, async () => {
    const parent = {
      ...uiRow('Parent', 1, false),
      children: [uiRow('Repeated', 2)],
    };
    const f = layerWindowFixture(
      [uiRow('Other', 1, true), uiRow('Repeated', 2), parent],
      { profile },
    );
    await createLayerActions(target, profile, f.input).selectLayerPath([
      'Parent',
      'Repeated',
    ]);
    assert.deepEqual(f.expanded, ['Parent']);
    assert.deepEqual(f.clicks, ['Repeated']);
    assert.equal(f.state.rows[1]?.selected ?? false, false);
    assert.equal(f.state.rows[2]?.selected ?? false, false);
    assert.equal(f.state.rows[3]?.selected, true);

    // A completed physical menu click can precede the queued Layers render:
    // the last observed old tree is complete, not an unmaterialized window.
    const delayed = layerWindowFixture(
      [
        uiRow('History Sentinel'),
        ...['Instance C', 'Instance B', 'Instance A'].flatMap((name) => [
          uiRow(name, 1, true),
          uiRow('Content', 2, true),
          uiRow('Caption', 3),
        ]),
        uiRow('Main Component', 1, true),
        uiRow('Compact', 2, false),
        uiRow('Default', 2, false),
      ],
      { profile, height: 390 },
    );
    const wait = delayed.driver.waitUntil.bind(delayed.driver);
    let materialized = false;
    delayed.driver.waitUntil = (condition, options) =>
      wait(async () => {
        const matched = await condition();
        if (!matched && !materialized) {
          assert.equal(delayed.read().rows.length, 13);
          assert.deepEqual(delayed.clicks, []);
          delayed.state.rows.splice(
            11,
            0,
            uiRow('Variant 1', 2, true),
            uiRow('Compact Content 1', 3, true),
            uiRow('Compact Caption 1', 4),
          );
          delayed.state.height = 480;
          delayed.state.generation++;
          materialized = true;
        }
        return matched;
      }, options);
    await createLayerActions(target, profile, delayed.input).selectLayerPath([
      'Main Component',
      'Variant 1',
    ]);
    assert.equal(materialized, true);
    assert.equal(delayed.read().rows.length, 16);
    assert.deepEqual(delayed.clicks, ['Variant 1']);
    assert.equal(delayed.state.rows[10]?.selected ?? false, false);
    assert.equal(delayed.state.rows[11]?.selected, true);
  });

  test(`${profile.id} adds an exact repeated child with Meta without replacing current selection`, async () => {
    const f = layerWindowFixture(
      [
        { ...uiRow('Existing'), selected: true },
        uiRow('Other', 1, true),
        uiRow('Repeated', 2),
        uiRow('Parent', 1, true),
        uiRow('Repeated', 2),
      ],
      { profile },
    );
    await createLayerActions(target, profile, f.input).addLayerPathToSelection([
      'Parent',
      'Repeated',
    ]);
    assert.deepEqual(f.clicks, ['Repeated']);
    assert.equal(f.state.rows[0]?.selected, true);
    assert.equal(f.state.rows[2]?.selected ?? false, false);
    assert.equal(f.state.rows[4]?.selected, true);
  });
  test(`${profile.id} leaves an already selected row selected instead of toggling it out`, async () => {
    const f = layerWindowFixture(
      [
        { ...uiRow('Existing'), selected: true },
        { ...uiRow('Target'), selected: true },
      ],
      { profile },
    );
    await createLayerActions(target, profile, f.input).addLayerPathToSelection([
      'Target',
    ]);
    assert.deepEqual(f.clicks, []);
    assert.equal(f.state.rows[0]?.selected, true);
    assert.equal(f.state.rows[1]?.selected, true);
  });
  test(`${profile.id} uses the visible row portion and reveals a horizontally clipped disclosure`, async () => {
    const f = layerWindowFixture(
      [
        uiRow('First'),
        uiRow('Second'),
        { ...uiRow('Parent', 1, false), children: [uiRow('Child', 2)] },
      ],
      { profile, rowWidth: 1000 },
    );
    const actions = createLayerActions(target, profile, f.input);
    await actions.selectLayerPath(['First']);
    await actions.addLayerPathToSelection(['Second']);
    assert.equal(f.state.rows[0]?.selected, true);
    assert.equal(f.state.rows[1]?.selected, true);
    assert.equal(f.state.left, 0);

    await actions.selectLayerPath(['Parent', 'Child']);
    assert.ok(
      f.state.left > 0,
      'uses actual viewport scroll to reveal the chevron',
    );
    assert.deepEqual(f.expanded, ['Parent']);
    assert.deepEqual(f.clicks, ['First', 'Second', 'Child']);
    assert.equal(f.state.rows[2]?.selected ?? false, false);
    assert.equal(f.state.rows[3]?.selected, true);
    const left = profile.id === 'macos-mac2' ? 600 : 10;
    assert.ok(
      f.physicalClicks.every(
        (point) => point.x >= left && point.x < left + 200,
      ),
    );
  });

  test(`${profile.id} keeps a short drag within the visible portion of wide rows`, async () => {
    const f = layerWindowFixture(
      [
        uiRow('Parent', 1, true),
        ...uiRoots(35).map((row) => ({ ...row, level: 2 })),
      ],
      { profile, rowWidth: 1000 },
    );
    await createLayerActions(target, profile, f.input).dragLayerPath(
      ['Parent', 'Root 31'],
      ['Parent', 'Root 33'],
      'after',
    );
    assert.equal(
      f.read().rows[0]?.position,
      32,
      'ancestry replay restores the deliberately aligned drag window',
    );
    assert.ok(
      f.read().rows.every((row) => row.level === 2),
      'parent is outside the action window',
    );
    assert.equal(f.drags.length, 1);
    const { source, delta } = f.drags[0]!;
    const left = profile.id === 'macos-mac2' ? 600 : 10;
    const startX = source.x + source.width / 2;
    assert.ok(startX >= left && startX < left + 200);
    assert.ok(startX + delta.x >= left && startX + delta.x < left + 200);
    assert.ok(delta.y > 0);
  });

  test(`${profile.id} rejects a stale repeated child after its parents swap positions`, async () => {
    const f = layerWindowFixture(
      [
        uiRow('A', 1, true),
        uiRow('Repeated', 2),
        uiRow('B', 1, true),
        uiRow('Repeated', 2),
      ],
      { profile },
    );
    const viewport = createLayerViewport(target, profile);
    const result = await resolveLayerPath(viewport, ['A', 'Repeated']);
    // The target's name, level, ordinal, and set size stay identical; its parent changes.
    f.state.rows = [
      f.state.rows[2]!,
      f.state.rows[3]!,
      f.state.rows[0]!,
      f.state.rows[1]!,
    ];
    await assert.rejects(
      () => viewport.control(result),
      /ancestry changed after path resolution/,
    );
    assert.deepEqual(f.clicks, []);
    assert.deepEqual(f.drags, []);
  });
}

for (const profile of [MACOS_MAC2_PROFILE, MACOS_EMBEDDED_PROFILE]) {
  test(`${profile.id} retries one acknowledged but swallowed layer activation`, async () => {
    const f = layerWindowFixture(uiRoots(6), { profile });
    f.state.swallowClicks = 1;
    await createLayerActions(MACOS_TARGET, profile, f.input).selectLayerPath([
      'Root 6',
    ]);
    assert.deepEqual(f.clicks, ['Root 6', 'Root 6']);
    assert.equal(f.state.rows[5]?.selected, true);
  });
}

test('Mac2 maps repeated names by fresh scoped AX ordering even when query order is reversed', async () => {
  const f = layerWindowFixture(
    [
      uiRow('A', 1, true),
      uiRow('Repeated', 2),
      uiRow('B', 1, true),
      uiRow('Repeated', 2),
    ],
    { profile: MACOS_MAC2_PROFILE },
  );
  f.state.reverseAx = true;
  await createLayerActions(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    f.input,
  ).selectLayerPath(['B', 'Repeated']);
  assert.equal(f.state.rows[1]?.selected ?? false, false);
  assert.equal(f.state.rows[3]?.selected, true);
});

test('Mac2 refuses a mismatched AX window rather than choosing a same-name row by distance', async () => {
  const f = layerWindowFixture(uiRoots(10), { profile: MACOS_MAC2_PROFILE });
  f.state.extraAx = true;
  const viewport = createLayerViewport(MACOS_TARGET, MACOS_MAC2_PROFILE);
  const result = await resolveLayerPath(viewport, ['Root 1']);
  await assert.rejects(
    () => viewport.control(result),
    /Scoped AX row sequence/,
  );
  assert.deepEqual(f.clicks, []);
});

test('logical order is based on global ordinals after all ancestor expansions', async () => {
  const f = layerWindowFixture([
    {
      ...uiRow('Parent', 1, false),
      children: [
        uiRow('Child', 2),
        ...uiRoots(15).map((r) => ({ ...r, level: 2 })),
      ],
    },
    uiRow('After'),
  ]);
  const order = await createLayerActions(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    f.input,
  ).layerTreeOrder([['After'], ['Parent', 'Child'], ['Parent']]);
  assert.deepEqual(order, ['Parent', 'Child', 'After']);
  assert.deepEqual(f.clicks, []);
});

test('fresh mapping rejects changed tree size after resolution before input', async () => {
  const f = layerWindowFixture(uiRoots(10));
  const viewport = createLayerViewport(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const result = await resolveLayerPath(viewport, ['Root 1']);
  f.state.rows.push(uiRow('Concurrent addition'));
  await assert.rejects(
    () => viewport.control(result),
    /size changed after path resolution/,
  );
  assert.deepEqual(f.clicks, []);
});

test('drag maps both endpoints after restoring one common viewport', async () => {
  const f = layerWindowFixture(uiRoots(35));
  await createLayerActions(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    f.input,
  ).dragLayerPath(['Root 31'], ['Root 33'], 'after');
  assert.equal(f.drags.length, 1);
  assert.ok(f.drags[0]!.delta.y > 0);
});

test('far drag fails explicitly before input instead of using an unmounted source', async () => {
  const f = layerWindowFixture(uiRoots(35));
  await assert.rejects(
    () =>
      createLayerActions(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        f.input,
      ).dragLayerPath(['Root 1'], ['Root 35'], 'inside'),
    /continuing physical drag transport/,
  );
  assert.deepEqual(f.drags, []);
});

test('identical complete paths fail before any physical selection', async () => {
  const f = layerWindowFixture([
    uiRow('A', 1, true),
    uiRow('Repeated', 2),
    uiRow('A', 1, true),
    uiRow('Repeated', 2),
  ]);
  await assert.rejects(
    () =>
      createLayerActions(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        f.input,
      ).selectLayerPath(['A', 'Repeated']),
    /Multiple visible rows/,
  );
  assert.deepEqual(f.clicks, []);
  assert.equal(f.transports.length, 1, 'ambiguity is fatal on the first scan');

  const invalid = layerWindowFixture([
    uiRow('Main Component', 1, true),
    uiRow('Variant 1', 3),
  ]);
  await assert.rejects(
    () =>
      createLayerActions(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        invalid.input,
      ).selectLayerPath(['Main Component', 'Variant 1']),
    (error: unknown) =>
      error instanceof ResolutionError && error.code === 'INVALID_HIERARCHY',
  );
  assert.equal(
    invalid.transports.length,
    1,
    'invalid hierarchy is fatal on the first scan',
  );
  assert.deepEqual(invalid.clicks, []);
});

test('fully visible windows scan all paths even in a one-control viewport', async () => {
  const definitions = Array.from({ length: 15 }, (_, i) => [
    uiRow(`Parent ${i}`, 1, true),
    uiRow('Repeated', 2),
    uiRow('Other', 2),
  ]).flat();
  for (const height of [28, 50, 75, 390]) {
    for (let parent = 0; parent < 15; parent++) {
      for (const child of [undefined, 'Repeated', 'Other']) {
        const path = child ? [`Parent ${parent}`, child] : [`Parent ${parent}`];
        const f = layerWindowFixture(definitions, { height });
        const result = await resolveLayerPath(f.adapter, path);
        assert.equal(
          result.row.position,
          parent * 3 + (child === 'Repeated' ? 2 : child === 'Other' ? 3 : 1),
        );
        assert.ok(
          f.read().rows.some((row) => row.position === result.row.position),
        );
      }
    }
  }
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

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} observes logical order in one call-owned tree scan without multiplying transport per path`, async () => {
    const definitions = [
      uiRow('Parent', 1, true),
      ...uiRoots(35).map((row) => ({ ...row, level: 2 })),
    ];
    const f = layerWindowFixture(definitions, { profile, height: 362 });
    const viewport = createLayerViewport(target, profile);
    await resolveLayerPath(viewport, ['Parent', 'Root 31']);
    const single = f.transports.length;
    const before = f.transports.length;
    const order = await createLayerActions(
      target,
      profile,
      f.input,
    ).layerTreeOrder([
      ['Parent', 'Root 33'],
      ['Parent', 'Root 31'],
      ['Parent', 'Root 32'],
    ]);
    assert.deepEqual(order, ['Root 31', 'Root 32', 'Root 33']);
    assert.ok(
      f.transports.length - before <= single + 2,
      `three paths took ${f.transports.length - before} observations versus ${single} for one`,
    );
    assert.deepEqual(f.clicks, []);

    const delayed = layerWindowFixture([uiRow('Parent', 1, true)], { profile });
    const wait = delayed.driver.waitUntil.bind(delayed.driver);
    delayed.driver.waitUntil = (condition, options) =>
      wait(async () => {
        const matched = await condition();
        if (!matched && delayed.state.rows.length === 1) {
          delayed.state.rows.push(uiRow('New child', 2));
          delayed.state.generation++;
        }
        return matched;
      }, options);
    assert.deepEqual(
      await createLayerActions(target, profile, delayed.input).layerTreeOrder([
        ['Parent'],
        ['Parent', 'New child'],
      ]),
      ['Parent', 'New child'],
    );
    assert.deepEqual(delayed.clicks, []);
  });
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} observes one fresh control and its geometry between exactly two window guards`, async () => {
    const f = layerWindowFixture(uiRoots(3), { profile });
    const viewport = createLayerViewport(target, profile);
    const result = await resolveLayerPath(viewport, ['Root 1']);
    const reads = f.transports.length;
    const trees = f.observations.trees;
    const geometry = await viewport.geometry(result);
    assert.equal(
      f.transports.length - reads,
      2,
      'one before/after observation, with no nested control re-observation',
    );
    assert.equal(
      f.observations.trees - trees,
      1,
      'the same scoped tree owns mapping and geometry',
    );
    assert.equal(geometry.bounds.x, profile.id === 'macos-mac2' ? 600 : 10);
    assert.deepEqual(f.clicks, []);
  });
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} discards geometry when the visible row changes during control mapping`, async () => {
    const f = layerWindowFixture(uiRoots(3), { profile });
    const viewport = createLayerViewport(target, profile);
    const result = await resolveLayerPath(viewport, ['Root 1']);
    const query = f.driver.$$.bind(f.driver);
    let changed = false;
    f.driver.$$ = async (selector) => {
      const controls = await query(selector);
      if (!changed && selector.includes('Main layers')) {
        changed = true;
        f.state.rows[0]!.name = 'Concurrent replacement';
      }
      return controls;
    };
    await assert.rejects(
      () => viewport.geometry(result),
      /fresh visible Layers control/,
    );
    assert.deepEqual(f.clicks, []);
    assert.deepEqual(f.drags, []);
  });
}

for (const [target, profile] of [
  [WEB_TARGET, WEB_CHROMIUM_PROFILE],
  [MACOS_TARGET, MACOS_EMBEDDED_PROFILE],
  [MACOS_TARGET, MACOS_MAC2_PROFILE],
] as const) {
  test(`${profile.id} revalidates a collapsed nested prefix after alignment hides its ancestor`, async () => {
    const f = layerWindowFixture(
      [
        uiRow('Parent', 1, true),
        uiRow('Other child', 2),
        { ...uiRow('Collapsed', 2, false), children: [uiRow('Deep child', 3)] },
        ...uiRoots(8),
      ],
      { profile },
    );
    await createLayerActions(target, profile, f.input).selectLayerPath([
      'Parent',
      'Collapsed',
      'Deep child',
    ]);
    assert.deepEqual(f.expanded, ['Collapsed']);
    assert.deepEqual(f.clicks, ['Deep child']);
    assert.equal(f.state.rows[0]?.selected ?? false, false);
    assert.equal(f.state.rows[2]?.selected ?? false, false);
    assert.equal(f.state.rows[3]?.selected, true);
  });
}

test('collapsed prefix revalidation rejects a changed offscreen ancestor before input', async () => {
  const f = layerWindowFixture([
    uiRow('Parent', 1, true),
    uiRow('Other child', 2),
    { ...uiRow('Collapsed', 2, false), children: [uiRow('Deep child', 3)] },
    ...uiRoots(8),
  ]);
  const viewport = createLayerViewport(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const result = await resolveLayerPath(viewport, [
    'Parent',
    'Collapsed',
    'Deep child',
  ]);
  assert.equal(result.kind, 'expand');
  await viewport.align(result.row.position);
  assert.ok(f.read().rows.every((row) => row.name !== 'Parent'));
  f.state.rows[0]!.name = 'Changed parent';
  await assert.rejects(
    () => viewport.geometry(result),
    /No visible path or collapsed prefix/,
  );
  assert.deepEqual(f.clicks, []);
  assert.deepEqual(f.physicalClicks, []);
  assert.deepEqual(f.drags, []);
});
