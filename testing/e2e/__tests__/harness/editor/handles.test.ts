import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import type { Rect } from '../../../harness/core/input/input.ts';
import { WEB_TARGET } from '../../../harness/core/runtime/target.ts';
import { WEB_CHROMIUM_PROFILE } from '../../../harness/core/runtime/automationProfile.ts';
import { createEditorHandle } from '../../../harness/editor/handles.ts';
import {
  exercisePointerTarget,
  expectedPointerTargetCalls,
  POINTER_TARGET_ACTION_COUNT,
  recordingPointerInput,
} from '../core/input/_fakeInput.ts';
import { webNameSelector } from '../core/accessibility/_fakeAccessibility.ts';

const HANDLE_NAME = 'Movable rectangle — bottom right resize handle';
const HANDLE_BOUNDS: Rect = { x: 300, y: 260, width: 8, height: 8 };

function installBrowser(matches: readonly unknown[]): void {
  const canvasRoot = {
    async $$(selector: string) {
      assert.equal(selector, webNameSelector(HANDLE_NAME));
      return matches;
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
        return [canvasRoot];
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, 'handle-1');
        return HANDLE_BOUNDS;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
}

test('a handle targets its reported canvas-scoped bounds for click and drag', async () => {
  installBrowser([{ elementId: 'handle-1' }]);
  const { calls, input } = recordingPointerInput();

  const handle = await createEditorHandle(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    HANDLE_NAME,
  );
  assert.deepEqual(await handle.bounds(), HANDLE_BOUNDS);

  await handle.click();
  await handle.dragBy({ x: 12, y: -4 });

  assert.deepEqual(calls, [
    { method: 'clickBounds', bounds: HANDLE_BOUNDS, options: undefined },
    {
      method: 'dragBoundsBy',
      bounds: HANDLE_BOUNDS,
      delta: { x: 12, y: -4 },
      options: undefined,
    },
  ]);
});

test('a handle re-resolves bounds once for every shared physical action', async () => {
  let namedResolutions = 0;
  const expectedBounds = Array.from(
    { length: POINTER_TARGET_ACTION_COUNT },
    (_, index) => ({
      x: 300 + index * 5,
      y: 260 + index * 5,
      width: 8,
      height: 8,
    }),
  );
  const canvasRoot = {
    async $$(selector: string) {
      assert.equal(selector, webNameSelector(HANDLE_NAME));
      const resolution = namedResolutions++;
      return [{ elementId: `handle-${resolution}` }];
    },
  };
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
        return [canvasRoot];
      },
      async getElementRect(elementId: string) {
        const index = Number(elementId.replace('handle-', '')) - 1;
        return expectedBounds[index];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const { calls, input } = recordingPointerInput();

  const handle = await createEditorHandle(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    HANDLE_NAME,
  );
  await exercisePointerTarget(handle);

  assert.equal(namedResolutions, POINTER_TARGET_ACTION_COUNT + 1);
  assert.deepEqual(calls, expectedPointerTargetCalls(expectedBounds));
});

test('a handle rejects an ambiguous accessible name inside the canvas', async () => {
  installBrowser([{ elementId: 'a' }, { elementId: 'b' }]);
  const { input } = recordingPointerInput();

  await assert.rejects(
    createEditorHandle(WEB_TARGET, WEB_CHROMIUM_PROFILE, input, HANDLE_NAME),
    new RegExp(`Expected one accessible name "${HANDLE_NAME}", found 2`),
  );
});

test('a handle rejects an empty accessible name', async () => {
  const { input } = recordingPointerInput();
  await assert.rejects(
    createEditorHandle(WEB_TARGET, WEB_CHROMIUM_PROFILE, input, '   '),
    /Canvas control accessible name cannot be empty/,
  );
});
