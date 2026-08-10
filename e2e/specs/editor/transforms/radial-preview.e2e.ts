import { browser, expect } from '@wdio/globals';

import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';
import type { HeldKey } from '../../../harness/core/input/program.ts';
import type { Rect } from '../../../harness/core/input/input.ts';
import { waitUntil } from '../../../harness/core/wait.ts';
import {
  contourMaskDistance,
  createContourSettlementObserver,
  type ContourMaskDistance,
} from '../../../harness/editor/visual/canvasPixels.ts';

// Keep the two far-right fixture nodes inside the public canvas viewport and
// clear of the open inspector, whose surface otherwise intercepts the handle.
const VIEWPORT = { x: -400, y: 20, scale: 0.6 } as const;
const DRAG = { x: 36, y: 24 } as const;
const COLOURS = Object.freeze({
  fill: Object.freeze({ r: 217, g: 217, b: 217, a: 255 }),
  background: Object.freeze({ r: 250, g: 250, b: 250, a: 255 }),
});

function mismatch(distance: ContourMaskDistance): number {
  if (distance.comparedPixels === 0) {
    throw new Error('Radial contour capture has no comparable known-colour pixels');
  }
  return distance.changedPixels / distance.comparedPixels;
}

function captureEvidence(png: Buffer) {
  const self = contourMaskDistance(png, png, COLOURS);
  return Object.freeze({
    totalPixels: self.totalPixels,
    comparedPixels: self.comparedPixels,
    foregroundPixels: self.beforeForegroundPixels,
    unknownPixels: self.beforeUnknownPixels,
  });
}

function requireFixtureForeground(
  distance: ContourMaskDistance,
  labels: readonly [string, string],
): void {
  for (const [label, foregroundPixels] of [
    [labels[0], distance.beforeForegroundPixels],
    [labels[1], distance.afterForegroundPixels],
  ] as const) {
    const fraction = foregroundPixels / distance.totalPixels;
    if (fraction <= 0.05) {
      throw new Error(
        `${label} radial capture fixture foreground ${fraction} is not above 5%; distance=${JSON.stringify(distance)}`,
      );
    }
  }
}

function observationRect(node: Rect): Rect {
  const padding = 20;
  return Object.freeze({
    x: node.x - padding,
    y: node.y - padding,
    width: node.width + DRAG.x + padding * 2,
    height: node.height + DRAG.y + padding * 2,
  });
}

async function waitForChangedCapture(
  harness: Harness,
  region: Rect,
  before: Buffer,
): Promise<Buffer> {
  let current: Buffer | undefined;
  let lastDistance: ContourMaskDistance | undefined;
  try {
    await browser.waitUntil(
      async () => {
        current = await harness.editor.canvas.captureRectPng(region);
        lastDistance = contourMaskDistance(before, current, COLOURS);
        requireFixtureForeground(lastDistance, ['before', 'live']);
        return mismatch(lastDistance) > 0.05;
      },
      { timeoutMsg: 'Radial live contour did not change by more than 5%' },
    );
  } catch (error: unknown) {
    const currentEvidence =
      current === undefined
        ? 'missing'
        : JSON.stringify(captureEvidence(current));
    throw new Error(
      `Radial live contour did not change by more than 5%; before=${JSON.stringify(captureEvidence(before))}; current=${currentEvidence}; distance=${JSON.stringify(lastDistance)}`,
      { cause: error },
    );
  }
  if (current === undefined) throw new Error('Live contour capture is missing');
  return current;
}

async function waitForStableCapture(
  harness: Harness,
  region: Rect,
  live: Buffer,
): Promise<Buffer> {
  let current: Buffer | undefined;
  const settlement = createContourSettlementObserver({
    maxMismatch: 0.005,
    requiredMatchingCaptures: 3,
  });
  await waitUntil(
    async () => {
      current = await harness.editor.canvas.captureRectPng(region);
      const distance = contourMaskDistance(live, current, COLOURS);
      requireFixtureForeground(distance, ['live', 'post-release']);
      return settlement.observe(mismatch(distance));
    },
    {
      description:
        'three agreeing post-release radial contour captures at or below 0.5%',
    },
  );
  if (current === undefined)
    throw new Error('Committed contour capture is missing');
  return current;
}

async function runRadialCase(
  harness: Harness,
  options: Readonly<{
    name: string;
    heldKeys?: readonly HeldKey[];
    expectedWidth: string;
    expectedHeight: string;
  }>,
): Promise<void> {
  await harness.app.prepareScenario('selection-transforms', {
    viewport: VIEWPORT,
  });
  await harness.editor.setPanels('open');
  await harness.editor.selectLayerPath([options.name]);
  await harness.editor.waitForSelectedNames([options.name]);

  const nodeBounds = await (await harness.editor.node(options.name)).bounds();
  const region = observationRect(nodeBounds);
  const before = await harness.editor.canvas.captureRectPng(region);
  const handle = await harness.editor.handle(
    `${options.name} — bottom right resize handle`,
  );
  const handleBefore = await handle.bounds();
  const held = await handle.beginDragBy(DRAG, {
    whileHolding: options.heldKeys,
  });
  let live: Buffer | undefined;
  let probeFailure: unknown;
  try {
    try {
      live = await waitForChangedCapture(harness, region, before);
    } catch (error: unknown) {
      const [handleLive, nodeLive] = await Promise.all([
        handle.bounds(),
        (await harness.editor.node(options.name)).bounds(),
      ]);
      probeFailure = new Error(
        `Held radial evidence: handleBefore=${JSON.stringify(handleBefore)}; handleLive=${JSON.stringify(handleLive)}; nodeBefore=${JSON.stringify(nodeBounds)}; nodeLive=${JSON.stringify(nodeLive)}; probe=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } finally {
    await held.release();
  }

  if (probeFailure !== undefined) {
    const post = await harness.editor.canvas.captureRectPng(region);
    const [width, height, handlePost, nodePost] = await Promise.all([
      (await harness.editor.property('W')).value(),
      (await harness.editor.property('H')).value(),
      handle.bounds(),
      (await harness.editor.node(options.name)).bounds(),
    ]);
    throw new Error(
      `${probeFailure instanceof Error ? probeFailure.message : String(probeFailure)}; postW=${JSON.stringify(width)}; postH=${JSON.stringify(height)}; handlePost=${JSON.stringify(handlePost)}; nodePost=${JSON.stringify(nodePost)}; preToPost=${JSON.stringify(contourMaskDistance(before, post, COLOURS))}; postCapture=${JSON.stringify(captureEvidence(post))}`,
      { cause: probeFailure },
    );
  }
  if (live === undefined) throw new Error('Live contour capture is missing');

  await (
    await harness.editor.property('W')
  ).waitForValue(options.expectedWidth);
  await (
    await harness.editor.property('H')
  ).waitForValue(options.expectedHeight);
  const post = await waitForStableCapture(harness, region, live);
  const preToLive = mismatch(contourMaskDistance(before, live, COLOURS));
  const liveToPost = mismatch(contourMaskDistance(live, post, COLOURS));
  expect(preToLive).toBeGreaterThan(0.05);
  expect(liveToPost).toBeLessThanOrEqual(0.005);
}

describe('editor rounded radial live preview', () => {
  const harness = createHarness();

  it('Case A — rounded polygon non-uniform resize has no pointerup contour jump', async () => {
    await runRadialCase(harness, {
      name: 'Rounded Preview Polygon',
      expectedWidth: '280',
      expectedHeight: '110',
    });
  });

  it('Case B — rounded star Control-scale has no pointerup contour jump', async () => {
    await runRadialCase(harness, {
      name: 'Rounded Preview Star',
      heldKeys: ['Control'],
      expectedWidth: '231',
      expectedHeight: '130',
    });
  });
});
