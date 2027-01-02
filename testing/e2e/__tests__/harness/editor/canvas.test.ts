import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';
import { encode } from 'fast-png';

import {
  MACOS_EMBEDDED_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../harness/core/runtime/automationProfile.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import {
  createEditorCanvas,
  parseCanvasVisibleRect,
  resolveCanvasRoot,
  resolveCanvasNode,
} from '../../../harness/editor/canvas.ts';
import { decodeRgbaImage } from '../../../harness/editor/visual/pngComparison.ts';
import { recordingPointerInput } from '../core/input/_fakeInput.ts';
import { createInput } from '../../../harness/core/input/input.ts';
import { testExecution } from '../../support/executionTestUtils.ts';

test('visible canvas geometry requires a positive finite rectangle', () => {
  assert.deepEqual(
    parseCanvasVisibleRect(
      JSON.stringify({ x: 240, y: 42, width: 948, height: 752 }),
    ),
    { x: 240, y: 42, width: 948, height: 752 },
  );
  assert.throws(
    () =>
      parseCanvasVisibleRect(
        JSON.stringify({ x: 240, y: 42, width: 0, height: 752 }),
      ),
    /positive finite rectangle/,
  );
});

test('canvas root waits through a transient empty accessibility snapshot', async () => {
  const canvas = Symbol('canvas');
  let attempts = 0;

  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
        attempts += 1;
        return attempts === 1 ? [] : [canvas];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );

  assert.equal(
    await resolveCanvasRoot(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    canvas,
  );
  assert.equal(attempts, 2);
});

test('Main canvas resolution still rejects duplicate Main roots', async () => {
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
        return [Symbol('first Main'), Symbol('duplicate Main')];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        return condition();
      },
    },
    false,
  );
  await assert.rejects(
    resolveCanvasRoot(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    /Expected one canvas accessibility root, found 2/,
  );
});

test('waitForNodeCount resolves only when the accessible name count matches', async () => {
  // The unrelated node disappears after plural lookup, exactly while the old
  // all-row reader tried its aria-label. A stable named node remains usable.
  const publications = [
    ['Copy Me', 'Other'],
    ['Copy Me', 'Other'],
    ['Copy Me', 'Copy Me', 'Other'],
  ];
  let polls = 0;
  let requestedName = 'Copy Me';
  let requestedLiteral = '"Copy Me"';
  // eslint-disable-next-line prefer-const -- The stub reads it before it is set.
  let driverFailure: Error | undefined;
  const missingRow = new Error('A JavaScript exception occurred');
  const queries: string[] = [];
  const main =
    '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]';
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        queries.push(selector);
        if (driverFailure) throw driverFailure;
        const names =
          publications[Math.min(polls, publications.length - 1)] ?? [];
        polls += 1;
        const nodes = names.map((name) => ({
          async getAttribute(attribute: string) {
            assert.equal(attribute, 'aria-label');
            if (name === 'Other') throw missingRow;
            return name;
          },
        }));
        if (
          selector === '[role="main"][aria-label="Canvas"] [role="treeitem"]'
        ) {
          // Old behavior also includes a same-name Side mirror. The source fix
          // must express Main ownership, not silently merge distinct canvases.
          return [
            ...nodes,
            {
              async getAttribute() {
                return requestedName;
              },
            },
          ];
        }
        assert.equal(
          selector,
          `${main} [role="treeitem"][aria-label=${requestedLiteral}]`,
        );
        return nodes.filter((_, index) => names[index] === requestedName);
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error('fake timeout');
      },
    },
    false,
  );
  const canvas = createEditorCanvas(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingPointerInput().input,
    testExecution(WEB_TARGET),
  );

  await canvas.waitForNodeCount('Copy Me', 2);
  assert.equal(polls, 3);
  await assert.rejects(
    resolveCanvasNode(WEB_TARGET, WEB_CHROMIUM_PROFILE, 'Copy Me'),
    /Expected one accessible name "Copy Me", found 2/,
  );

  // CSS syntax characters, line breaks and Unicode are exact literal names.
  requestedName = 'Quote"\\\nA😀';
  requestedLiteral = '"Quote\\22 \\5c \\a A😀"';
  publications.splice(0, publications.length, [requestedName, 'Other']);
  polls = 0;
  await canvas.waitForNodeCount(requestedName, 1);
  requestedName = 'Missing';
  requestedLiteral = '"Missing"';
  await canvas.waitForNodeCount(requestedName, 0);

  const beforeInvalidName = queries.length;
  await assert.rejects(canvas.waitForNodeCount('\0', 0), /cannot contain NUL/);
  assert.equal(queries.length, beforeInvalidName);

  // Serious provider failures remain failures, including the generic exception
  // emitted by the embedded provider. The harness does not retry their text.
  driverFailure = new Error('A JavaScript exception occurred');
  const beforeFailure = queries.length;
  await assert.rejects(
    canvas.waitForNodeCount('Missing', 0),
    (error) => error === driverFailure,
  );
  assert.equal(queries.length, beforeFailure + 1);
});

test('captureRectPng crops one fixed screen-space region from the canvas root', async () => {
  const width = 4;
  const height = 4;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set([x * 20, y * 30, 100, 255], (y * width + x) * 4);
    }
  }
  const screenshot = Buffer.from(
    encode({ width, height, channels: 4, depth: 8, data }),
  ).toString('base64');
  let screenshotCalls = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
        return [{ elementId: 'canvas-root' }];
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, 'canvas-root');
        return { x: 10, y: 20, width: 4, height: 4 };
      },
      async takeElementScreenshot(elementId: string) {
        assert.equal(elementId, 'canvas-root');
        screenshotCalls += 1;
        return screenshot;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const canvas = createEditorCanvas(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingPointerInput().input,
    testExecution(WEB_TARGET),
  );

  const cropped = decodeRgbaImage(
    await canvas.captureRectPng({ x: 11, y: 21, width: 2, height: 2 }),
    'cropped capture',
  );

  assert.equal(screenshotCalls, 1);
  assert.equal(cropped.width, 2);
  assert.equal(cropped.height, 2);
  assert.deepEqual([...cropped.data.slice(0, 4)], [20, 30, 100, 255]);
});

test('macOS node pixels read the native renderer beneath the transparent WebView', async () => {
  const root = { elementId: 'canvas-root' };
  const node = {
    elementId: 'rectangle',
    async getAttribute(name: string) {
      assert.equal(name, 'aria-label');
      return 'Rectangle';
    },
  };
  const samples: Array<readonly [number, number]> = [];
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (
          selector ===
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]'
        ) {
          return [root];
        }
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"] [role="treeitem"][aria-label="Rectangle"]',
        );
        return [node];
      },
      async getElementRect(elementId: string) {
        return elementId === 'canvas-root'
          ? { x: 10, y: 20, width: 100, height: 80 }
          : { x: 30, y: 40, width: 20, height: 10 };
      },
      async execute() {
        return 2;
      },
      async crystalSampleRendererPixel(x: number, y: number) {
        samples.push([x, y]);
        return { r: 12, g: 34, b: 56, a: 255 };
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const canvas = createEditorCanvas(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    recordingPointerInput().input,
    testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
  );

  assert.deepEqual(await canvas.nodePixel('Rectangle'), {
    r: 12,
    g: 34,
    b: 56,
    a: 255,
  });
  assert.deepEqual(samples, [[60, 50]]);
});

for (const creationToolSelected of [true, false]) {
  test(`macOS held pixels ${creationToolSelected ? 'follow a creation preview beyond the initial threshold' : 'keep node geometry for an existing selection'}`, async () => {
    const root = { elementId: 'canvas-root' };
    const node = {
      elementId: 'frame',
      async getAttribute(name: string) {
        if (name === 'aria-selected') return 'true';
        assert.equal(name, 'aria-label');
        return 'Frame';
      },
    };
    const samples: Array<readonly [number, number]> = [];
    _setGlobal(
      'browser',
      {
        async $$(selector: string) {
          if (
            selector ===
            '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]'
          ) {
            return [root];
          }
          assert.equal(
            selector,
            '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"] [role="treeitem"][aria-label="Frame"]',
          );
          return [node];
        },
        async getElementRect(elementId: string) {
          return elementId === 'canvas-root'
            ? { x: 0, y: 0, width: 1200, height: 800 }
            : { x: 519, y: 298, width: 12, height: 10 };
        },
        async execute(_fn: unknown, labels?: readonly string[]) {
          return labels === undefined ? 2 : creationToolSelected;
        },
        async crystalBeginNativePointer() {
          return {
            status: 'success',
            protocolVersion: 1,
            command: 'perform',
            programId: 'held-drag',
            executedEventCount: 3,
            elapsedDurationMs: 120,
            finalPointerState: {
              position: { x: 799, y: 538 },
              pressedButtons: ['primary'],
              pressedModifiers: [],
            },
            nativeDispatchLog: [],
          };
        },
        async crystalReleaseNativePointer() {
          return {
            status: 'success',
            protocolVersion: 1,
            command: 'release_all',
            executedEventCount: 1,
            elapsedDurationMs: 0,
            finalPointerState: {
              position: { x: 799, y: 538 },
              pressedButtons: [],
              pressedModifiers: [],
            },
          };
        },
        async crystalSampleRendererPixel(x: number, y: number) {
          samples.push([x, y]);
          return { r: 217, g: 217, b: 217, a: 255 };
        },
        async waitUntil(condition: () => Promise<boolean>) {
          assert.equal(await condition(), true);
          return true;
        },
      },
      false,
    );
    const input = createInput(MACOS_TARGET, MACOS_EMBEDDED_PROFILE);
    const canvas = createEditorCanvas(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      input,
      testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    );
    const held = await input.beginDragBoundsBy(
      { x: 518, y: 297, width: 2, height: 2 },
      { x: 280, y: 240 },
    );

    try {
      await canvas.nodePixel('Frame');
    } finally {
      await held.release();
    }

    assert.deepEqual(
      samples,
      creationToolSelected ? [[1318, 836]] : [[1050, 606]],
    );
  });
}
