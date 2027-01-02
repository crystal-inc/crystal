import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { createEditorNode } from '../../../harness/editor/node.ts';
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
  exercisePointerTarget,
  expectedPointerTargetCalls,
  noopPointerInput,
  POINTER_TARGET_ACTION_COUNT,
  recordingPointerInput,
} from '../core/input/_fakeInput.ts';

const unusedInput = noopPointerInput();

test('web editor node resolves the canvas scene treeitem by its accessible name', async () => {
  let generation = 1;
  const nodeElements = {
    1: {
      elementId: 'node-1',
      async getAttribute(name: string) {
        assert.equal(name, 'aria-label');
        return 'Movable rectangle';
      },
      async execute() {
        return JSON.stringify({ x: 20, y: 40, width: 60, height: 80 });
      },
    },
    2: {
      elementId: 'node-2',
      async getAttribute(name: string) {
        assert.equal(name, 'aria-label');
        return 'Movable rectangle';
      },
      async execute() {
        return JSON.stringify({ x: 220, y: 240, width: 60, height: 80 });
      },
    },
  } as const;
  _setGlobal(
    'browser',
    {
      async waitUntil(condition: () => Promise<boolean>) {
        // The scene mirror is queried through an observable wait, so a stub of
        // the canvas has to answer one: poll until the node shows up, exactly
        // as WDIO does, and let a fatal observation break out on its own.
        while (!(await condition())) {
          // Ask again.
        }
        return true;
      },
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"] [role="treeitem"][aria-label="Movable rectangle"]',
        );
        return [nodeElements[generation as 1 | 2]];
      },
      async getElementRect(elementId: string) {
        return elementId === 'node-1'
          ? { x: 10, y: 20, width: 30, height: 40 }
          : { x: 110, y: 120, width: 30, height: 40 };
      },
    },
    false,
  );

  const node = await createEditorNode(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    unusedInput,
    'Movable rectangle',
  );
  generation = 2;

  assert.deepEqual(await node.bounds(), {
    x: 220,
    y: 240,
    width: 60,
    height: 80,
  });
});

test('editor node rejects an ambiguous name inside Canvas', async () => {
  const duplicate = {
    async getAttribute(name: string) {
      assert.equal(name, 'aria-label');
      return 'Duplicate';
    },
  };
  _setGlobal(
    'browser',
    {
      async waitUntil(condition: () => Promise<boolean>) {
        // The scene mirror is queried through an observable wait, so a stub of
        // the canvas has to answer one: poll until the node shows up, exactly
        // as WDIO does, and let a fatal observation break out on its own.
        while (!(await condition())) {
          // Ask again.
        }
        return true;
      },
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"] [role="treeitem"][aria-label="Duplicate"]',
        );
        return [duplicate, duplicate];
      },
    },
    false,
  );

  await assert.rejects(
    createEditorNode(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      unusedInput,
      'Duplicate',
    ),
    /Expected one accessible name "Duplicate", found 2/,
  );
});

test('an editor node re-resolves bounds once for every shared physical action', async () => {
  let namedResolutions = 0;
  const expectedBounds = Array.from(
    { length: POINTER_TARGET_ACTION_COUNT },
    (_, index) => ({
      x: 100 + index * 10,
      y: 200 + index * 10,
      width: 30,
      height: 40,
    }),
  );
  _setGlobal(
    'browser',
    {
      async waitUntil(condition: () => Promise<boolean>) {
        // The scene mirror is queried through an observable wait, so a stub of
        // the canvas has to answer one: poll until the node shows up, exactly
        // as WDIO does, and let a fatal observation break out on its own.
        while (!(await condition())) {
          // Ask again.
        }
        return true;
      },
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"] [role="treeitem"][aria-label="Movable rectangle"]',
        );
        const resolution = namedResolutions++;
        return [
          {
            elementId: `node-${resolution}`,
            async getAttribute(name: string) {
              assert.equal(name, 'aria-label');
              return 'Movable rectangle';
            },
            async execute() {
              return JSON.stringify(expectedBounds[resolution - 1]);
            },
          },
        ];
      },
    },
    false,
  );
  const { calls, input } = recordingPointerInput();

  const node = await createEditorNode(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    'Movable rectangle',
  );
  await exercisePointerTarget(node);

  assert.equal(namedResolutions, POINTER_TARGET_ACTION_COUNT + 1);
  assert.deepEqual(calls, expectedPointerTargetCalls(expectedBounds));
});

for (const profile of [
  WEB_CHROMIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
]) {
  test(`${profile.id} reads exact local size without changing the physical input coordinate path`, async () => {
    const calls: string[] = [];
    let size: { width: number; height: number } | null = null;
    const element = {
      elementId: 'scene-node',
      async getAttribute() {
        return 'Text';
      },
      async execute() {
        return JSON.stringify({ x: 500, y: 700, width: 90, height: 100 });
      },
    };
    const root = {
      elementId: 'canvas',
      async $$() {
        return [element];
      },
    };
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          return selector.includes('treeitem') ? [element] : [root];
        },
        async waitUntil(condition: () => Promise<boolean>) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (await condition()) return true;
            size = { width: 42.125, height: 19.25 };
          }
          throw new Error('fake timeout');
        },
        async execute(
          script: string,
          operation: string,
          payload: { nodeName: string },
        ) {
          assert.equal(operation, 'scene-node-local-size');
          assert.equal(payload.nodeName, 'Text');
          calls.push('page');
          return { kind: operation, nodeName: payload.nodeName, size };
        },
        async crystalSceneNodeLocalSize(payload: { nodeName: string }) {
          calls.push('native-page');
          return {
            kind: 'scene-node-local-size',
            nodeName: payload.nodeName,
            size,
          };
        },
        async getElementRect() {
          return { x: 1500, y: 1700, width: 190, height: 200 };
        },
      },
      false,
    );
    const node = await createEditorNode(
      profile.id === 'web-chromium' ? WEB_TARGET : MACOS_TARGET,
      profile,
      unusedInput,
      'Text',
    );
    assert.deepEqual(await node.localSize(), { width: 42.125, height: 19.25 });
    assert.deepEqual(
      calls,
      profile.id === 'macos-mac2'
        ? ['native-page', 'native-page']
        : ['page', 'page'],
    );
    assert.deepEqual(
      await node.bounds(),
      profile.id === 'macos-mac2'
        ? { x: 1500, y: 1700, width: 190, height: 200 }
        : { x: 500, y: 700, width: 90, height: 100 },
    );
  });
}
