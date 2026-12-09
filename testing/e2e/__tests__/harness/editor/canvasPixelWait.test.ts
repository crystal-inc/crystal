import assert from 'node:assert/strict';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { MACOS_EMBEDDED_PROFILE } from '../../../harness/core/runtime/automationProfile.ts';
import { MACOS_TARGET } from '../../../harness/core/runtime/target.ts';
import { createEditorCanvas } from '../../../harness/editor/canvas.ts';
import type { CanvasPixel } from '../../../harness/editor/visual/canvasPixels.ts';
import { recordingPointerInput } from '../core/input/_fakeInput.ts';
import { testExecution } from '../../support/executionTestUtils.ts';

/**
 * The canvas is repainted AFTER the panel says the document changed, so a
 * sample taken as soon as the panel settles can catch the compositor mid-frame.
 * Measured on a real run: a fill crossing from `(92, 133, 255)` to
 * `(255, 51, 255)` read `(235, 72, 247)`, about 88% of the way along.
 *
 * These frames replay exactly that, so the settled answer is the last one and
 * every earlier one is a colour no assertion should ever see.
 */
const TRANSITION: readonly CanvasPixel[] = [
  { r: 92, g: 133, b: 255, a: 255 },
  { r: 173, g: 92, b: 255, a: 255 },
  { r: 235, g: 72, b: 247, a: 255 },
  { r: 255, g: 51, b: 255, a: 255 },
];

const SETTLED: CanvasPixel = { r: 255, g: 51, b: 255, a: 255 };

interface Fixture {
  readonly samples: Array<readonly [number, number]>;
  /** How many frames were pulled before the wait was satisfied. */
  reads(): number;
}

/**
 * The `macos-embedded` profile, whose `nodePixel` samples the native renderer
 * directly rather than cropping a screenshot. Using it here is the point: the
 * wait sits ABOVE that per-profile split, so proving it on the native path
 * proves it for both.
 */
function installRenderer(
  frames: readonly CanvasPixel[],
  maxAttempts = 16,
): Fixture {
  const root = { elementId: 'canvas-root' };
  const node = {
    elementId: 'rectangle',
    async getAttribute(): Promise<string> {
      return 'Rectangle';
    },
  };
  const samples: Array<readonly [number, number]> = [];
  let read = 0;
  _setGlobal(
    'browser',
    {
      async $$(selector: string) {
        return selector.includes('treeitem') ? [node] : [root];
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
        const frame = frames[Math.min(read, frames.length - 1)];
        read += 1;
        return frame;
      },
      async waitUntil(
        condition: () => Promise<boolean>,
        options: { readonly timeoutMsg: string },
      ) {
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error(options.timeoutMsg);
      },
    },
    false,
  );
  return { samples, reads: () => read };
}

function nativeCanvas() {
  return createEditorCanvas(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    recordingPointerInput().input,
    testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
  );
}

test('a half-painted frame is waited through, and the settled colour is returned', async () => {
  const fixture = installRenderer(TRANSITION);

  const pixel = await nativeCanvas().waitForNodePixel('Rectangle', SETTLED);

  assert.deepEqual(pixel, SETTLED);
  assert.equal(fixture.reads(), TRANSITION.length);
});

test('a colour that is already right is returned on the first sample', async () => {
  const fixture = installRenderer([SETTLED]);

  assert.deepEqual(
    await nativeCanvas().waitForNodePixel('Rectangle', SETTLED),
    SETTLED,
  );
  assert.equal(fixture.reads(), 1);
});

test('a genuinely wrong colour reads as a wrong colour, not as a bare timeout', async () => {
  const wrong: CanvasPixel = { r: 0, g: 200, b: 0, a: 255 };
  installRenderer([wrong]);

  await assert.rejects(
    nativeCanvas().waitForNodePixel('Rectangle', SETTLED),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      // The node it looked at…
      assert.match(error.message, /node "Rectangle"/);
      // …what it was waiting for…
      assert.match(error.message, /rgba\(255, 51, 255, 255\)/);
      // …and what it kept seeing instead.
      assert.match(
        error.message,
        /last observed: \{"r":0,"g":200,"b":0,"a":255\}/,
      );
      return true;
    },
  );
});

test('the default tolerance admits rounding and refuses a different colour', async () => {
  // Six per channel is the default; five is inside it, seven is not.
  installRenderer([{ r: 250, g: 56, b: 250, a: 255 }]);
  assert.deepEqual(
    await nativeCanvas().waitForNodePixel('Rectangle', SETTLED),
    {
      r: 250,
      g: 56,
      b: 250,
      a: 255,
    },
  );

  installRenderer([{ r: 248, g: 58, b: 248, a: 255 }]);
  await assert.rejects(
    nativeCanvas().waitForNodePixel('Rectangle', SETTLED),
    /within 6 per channel/,
  );
});

test('a caller sampling across an antialiased edge can widen the tolerance', async () => {
  installRenderer([{ r: 245, g: 61, b: 245, a: 255 }]);

  assert.deepEqual(
    await nativeCanvas().waitForNodePixel('Rectangle', SETTLED, {
      tolerance: 12,
    }),
    { r: 245, g: 61, b: 245, a: 255 },
  );
});

test('a nonsensical tolerance is refused before anything is sampled', async () => {
  const fixture = installRenderer([SETTLED]);
  const canvas = nativeCanvas();

  await assert.rejects(
    canvas.waitForNodePixel('Rectangle', SETTLED, { tolerance: -1 }),
    /finite and non-negative/,
  );
  await assert.rejects(
    canvas.waitForNodePixel('Rectangle', SETTLED, {
      tolerance: Number.NaN,
    }),
    /finite and non-negative/,
  );
  assert.equal(fixture.reads(), 0);
});

test('the sample point and padding reach the sampler unchanged', async () => {
  const fixture = installRenderer([SETTLED]);

  await nativeCanvas().waitForNodePixel('Rectangle', SETTLED, {
    at: { x: 0.05, y: 0.05 },
    padding: 2,
  });

  // Node box (30, 40, 20 × 10) grown by the padding to (28, 38, 24 × 14),
  // sampled 5% in, expressed relative to the canvas root (10, 20) at a device
  // ratio of 2: ((28 - 10) + 24 × 0.05) × 2 and ((38 - 20) + 14 × 0.05) × 2.
  assert.deepEqual(fixture.samples, [[38, 37]]);
});
