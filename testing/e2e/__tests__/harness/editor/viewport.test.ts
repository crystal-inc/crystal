import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import type { Rect } from '../../../harness/core/input/input.ts';
import type { HeldKey } from '../../../harness/core/input/program.ts';
import { WEB_TARGET } from '../../../harness/core/runtime/target.ts';
import { WEB_CHROMIUM_PROFILE } from '../../../harness/core/runtime/automationProfile.ts';
import { createEditorCanvas } from '../../../harness/editor/canvas.ts';
import { createPointerTarget } from '../../../harness/editor/pointerTarget.ts';
import { createCanvasViewport } from '../../../harness/editor/viewport.ts';
import {
  exercisePointerTarget,
  expectedPointerTargetCalls,
  POINTER_TARGET_ACTION_COUNT,
  recordingPointerInput,
} from '../core/input/_fakeInput.ts';
import { testExecution } from '../../support/executionTestUtils.ts';
import { webNameSelector } from '../core/accessibility/_fakeAccessibility.ts';

const CANVAS_BOUNDS: Rect = { x: 0, y: 0, width: 1000, height: 800 };
const VISIBLE_CANVAS_BOUNDS: Rect = {
  x: 240,
  y: 42,
  width: 748,
  height: 752,
};

function deferredPointerTarget(
  input: ReturnType<typeof recordingPointerInput>['input'],
) {
  let releaseBounds: ((bounds: Rect) => void) | undefined;
  let resolutionCount = 0;
  const target = createPointerTarget(() => {
    resolutionCount += 1;
    return new Promise<Rect>((resolve) => {
      releaseBounds = resolve;
    });
  }, input);
  return {
    target,
    resolutionCount: () => resolutionCount,
    release(bounds: Rect): void {
      if (releaseBounds === undefined) {
        throw new Error('Bounds resolution is not pending');
      }
      const resolve = releaseBounds;
      releaseBounds = undefined;
      resolve(bounds);
    },
  };
}

function installBrowser(): void {
  _setGlobal(
    'browser',
    {
      async getElementRect(elementId: string) {
        assert.equal(elementId, 'canvas-root');
        return CANVAS_BOUNDS;
      },
    },
    false,
  );
}

test('viewport bounds and canvas-relative point derive from the AX-detected root', async () => {
  installBrowser();
  const viewport = createCanvasViewport(
    async () =>
      ({
        elementId: 'canvas-root',
      }) as WebdriverIO.Element,
  );

  assert.deepEqual(await viewport.bounds(), CANVAS_BOUNDS);
  assert.deepEqual(await viewport.point(), {
    coordinateSpace: 'viewport',
    x: 500,
    y: 400,
  });
  assert.deepEqual(await viewport.point({ x: 0.25, y: 0.75 }), {
    coordinateSpace: 'viewport',
    x: 250,
    y: 600,
  });
});

test('canvas re-resolves bounds once for every shared physical action', async () => {
  let rootResolutions = 0;
  const expectedBounds = Array.from(
    { length: POINTER_TARGET_ACTION_COUNT },
    (_, index) => ({
      x: index * 10,
      y: index * 20,
      width: 1000,
      height: 800,
    }),
  );
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        if (
          selector ===
          '[data-canvas-view="main-canvas"] [data-canvas-accessibility-root][role="main"][aria-label="Canvas"]'
        ) {
          return [{ elementId: `canvas-${rootResolutions++}` }];
        }
        assert.equal(selector, webNameSelector('E2E canvas visible rect'));
        return [
          {
            async getAttribute(name: string) {
              assert.equal(name, 'value');
              return JSON.stringify({
                x: VISIBLE_CANVAS_BOUNDS.x,
                y: VISIBLE_CANVAS_BOUNDS.y,
                width: VISIBLE_CANVAS_BOUNDS.width,
                height: VISIBLE_CANVAS_BOUNDS.height,
              });
            },
          },
        ];
      },
      async getElementRect(elementId: string) {
        const index = Number(elementId.replace('canvas-', ''));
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
  const canvas = createEditorCanvas(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    testExecution(WEB_TARGET),
  );

  await exercisePointerTarget(canvas);

  assert.equal(rootResolutions, POINTER_TARGET_ACTION_COUNT);
  assert.deepEqual(
    calls,
    expectedPointerTargetCalls(
      expectedBounds.map((surface) => ({
        x: surface.x + VISIBLE_CANVAS_BOUNDS.x,
        y: surface.y + VISIBLE_CANVAS_BOUNDS.y,
        width: VISIBLE_CANVAS_BOUNDS.width,
        height: VISIBLE_CANVAS_BOUNDS.height,
      })),
    ),
  );
});

test('pointer target snapshots nested click options before awaiting bounds', async () => {
  const { calls, input } = recordingPointerInput();
  const deferred = deferredPointerTarget(input);
  const at = { x: 0.2, y: 0.3 };
  const whileHolding: HeldKey[] = ['Shift'];
  const options = { at, whileHolding };

  const pending = deferred.target.click(options);
  assert.equal(deferred.resolutionCount(), 1);
  at.x = 0.8;
  at.y = 0.9;
  whileHolding[0] = 'Alt';
  whileHolding.push('Meta');
  deferred.release(CANVAS_BOUNDS);
  await pending;

  assert.deepEqual(calls, [
    {
      method: 'clickBounds',
      bounds: CANVAS_BOUNDS,
      options: { at: { x: 0.2, y: 0.3 }, whileHolding: ['Shift'] },
    },
  ]);
});

test('pointer target snapshots drag endpoints before awaiting bounds', async () => {
  const { calls, input } = recordingPointerInput();
  const deferred = deferredPointerTarget(input);
  const from = { x: 0.1, y: 0.2 };
  const to = { x: 0.8, y: 0.9 };
  const whileHolding: HeldKey[] = ['Control'];
  const options = {
    from,
    to,
    button: 'middle' as const,
    whileHolding,
  };

  const pending = deferred.target.drag(options);
  assert.equal(deferred.resolutionCount(), 1);
  from.x = 0.4;
  to.y = 0.5;
  whileHolding[0] = 'Meta';
  deferred.release(CANVAS_BOUNDS);
  await pending;

  assert.deepEqual(calls, [
    {
      method: 'dragBounds',
      bounds: CANVAS_BOUNDS,
      options: {
        from: { x: 0.1, y: 0.2 },
        to: { x: 0.8, y: 0.9 },
        button: 'middle',
        whileHolding: ['Control'],
      },
    },
  ]);
});

test('pointer target snapshots a drag-through path before awaiting bounds', async () => {
  const { calls, input } = recordingPointerInput();
  const deferred = deferredPointerTarget(input);
  const points = [
    { x: 0.1, y: 0.2 },
    { x: 0.8, y: 0.9 },
  ];
  const whileHolding: HeldKey[] = ['Alt'];
  const options = { whileHolding };

  const pending = deferred.target.dragThrough(points, options);
  assert.equal(deferred.resolutionCount(), 1);
  points[0]!.x = 0.4;
  points.push({ x: 0.5, y: 0.6 });
  whileHolding[0] = 'Shift';
  deferred.release(CANVAS_BOUNDS);
  await pending;

  assert.deepEqual(calls, [
    {
      method: 'dragBoundsThrough',
      bounds: CANVAS_BOUNDS,
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.8, y: 0.9 },
      ],
      options: { whileHolding: ['Alt'] },
    },
  ]);
});

test('recording input keeps caller-independent nested snapshots', async () => {
  const { calls, input } = recordingPointerInput();
  const at = { x: 0.2, y: 0.3 };
  const whileHolding: HeldKey[] = ['Shift'];
  const options = { at, whileHolding };
  const points = [
    { x: 0.1, y: 0.2 },
    { x: 0.8, y: 0.9 },
  ];

  await input.clickBounds(CANVAS_BOUNDS, options);
  await input.dragBoundsThrough(CANVAS_BOUNDS, points);
  at.x = 0.7;
  whileHolding[0] = 'Alt';
  points[0]!.x = 0.5;
  points.push({ x: 0.4, y: 0.4 });

  assert.deepEqual(calls, [
    {
      method: 'clickBounds',
      bounds: CANVAS_BOUNDS,
      options: { at: { x: 0.2, y: 0.3 }, whileHolding: ['Shift'] },
    },
    {
      method: 'dragBoundsThrough',
      bounds: CANVAS_BOUNDS,
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.8, y: 0.9 },
      ],
      options: undefined,
    },
  ]);
});
