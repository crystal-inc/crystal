import { browser, expect } from '@wdio/globals';
import {
  readNativeDocument,
  readNativePresentation,
} from '../../../harness/core/native/observation.ts';
import {
  assertVisibleNativeDocument,
  isCurrentScenePresented,
} from '../../../harness/core/native/presentation.ts';
import { observedValue, waitUntilValue } from '../../../harness/core/wait.ts';

import type { Rect } from '../../../harness/core/input/input.ts';
import { createHarness } from '../../../harness/index.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from '../../../harness/editor/visual/canvasPixels.ts';

const FRAME_DELTA = { x: 280, y: 240 } as const;
const CANVAS_BACKGROUND = { x: 0.02, y: 0.02 } as const;
const PIXEL_DISTANCE_THRESHOLD = 5;
const CAPTURE_PADDING = 8;

function anchorBounds(point: Readonly<{ x: number; y: number }>): Rect {
  return { x: point.x - 1, y: point.y - 1, width: 2, height: 2 };
}

function expectSamePixel(
  actual: CanvasPixel,
  expectedPixel: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, expectedPixel) > PIXEL_DISTANCE_THRESHOLD) {
    throw new Error(
      `${because}: rendered ${formatPixel(actual)}, expected ${formatPixel(expectedPixel)}`,
    );
  }
}

function expectDifferentPixel(
  actual: CanvasPixel,
  other: CanvasPixel,
  because: string,
): void {
  if (channelDistance(actual, other) < PIXEL_DISTANCE_THRESHOLD) {
    throw new Error(
      `${because}: both rendered ${formatPixel(actual)} and ${formatPixel(other)}`,
    );
  }
}

describe('editor held frame capture', () => {
  const harness = createHarness();

  afterEach(async function () {
    if (harness.target.os !== 'macos') return;
    const document = await readNativeDocument();
    assertVisibleNativeDocument(document);
    const presentation = await waitUntilValue(
      async () => observedValue(await readNativePresentation()),
      isCurrentScenePresented,
      {
        description:
          'the current single-view scene to reach native presentation',
      },
    );
    const canvas = await harness.editor.canvas.bounds();
    const devicePixelRatio = await browser.execute(
      () => window.devicePixelRatio,
    );
    console.info(
      '[single-view-control]',
      JSON.stringify({
        test: this.currentTest?.title,
        automationProfile: harness.automationProfile.id,
        viewport: document.viewport,
        canvas,
        devicePixelRatio,
        presentation,
      }),
    );
  });

  it('FRAME-CAPTURE-001 — held pixels reveal content before one-step hierarchy settlement', async () => {
    await harness.app.prepareScenario('empty', {
      viewport: { x: 0, y: 0, scale: 1 },
    });
    await harness.editor.setPanels('open');

    const canvas = await harness.editor.canvas.bounds();
    const rectangleCenter = {
      x: Math.round(canvas.x + canvas.width * 0.55),
      y: Math.round(canvas.y + canvas.height * 0.5),
    };
    const frameStart = {
      x: rectangleCenter.x - FRAME_DELTA.x / 2,
      y: rectangleCenter.y - FRAME_DELTA.y / 2,
    };

    await harness.editor.selectTool('rectangle');
    await harness.editor.clickCanvas(rectangleCenter);
    await harness.editor.waitForSelectedNames(['Rectangle 1']);
    await harness.editor.selectLayerPath(['Rectangle 1']);
    const rectangleBefore =
      await harness.editor.canvas.nodePixel('Rectangle 1');
    const backgroundBefore =
      await harness.editor.canvas.canvasPixel(CANVAS_BACKGROUND);
    expectDifferentPixel(
      rectangleBefore,
      backgroundBefore,
      'the underlying rectangle must be visibly painted before frame creation',
    );

    await harness.editor.selectTool('frame');
    const held = await harness.input.beginDragBoundsBy(
      anchorBounds(frameStart),
      FRAME_DELTA,
    );
    try {
      await harness.editor.waitForSelectedNames(['Frame 1']);
      const heldContent = await harness.editor.canvas.nodePixel('Frame 1', {
        at: { x: 0.5, y: 0.5 },
      });
      const heldBody = await harness.editor.canvas.nodePixel('Frame 1', {
        at: { x: 0.15, y: 0.15 },
      });
      expectSamePixel(
        heldContent,
        rectangleBefore,
        'underlying content must stay visible through the held frame',
      );
      expectSamePixel(
        heldBody,
        backgroundBefore,
        'the held frame body must stay transparent',
      );
    } finally {
      await held.release();
    }

    await harness.editor.waitForSelectedNames(['Frame 1']);
    const releasedBody = await harness.editor.canvas.nodePixel('Frame 1', {
      at: { x: 0.15, y: 0.15 },
    });
    expectDifferentPixel(
      releasedBody,
      backgroundBefore,
      'the released frame must reveal its authored fill',
    );
    await harness.editor.selectLayerPath(['Frame 1', 'Rectangle 1']);
    expect(await harness.editor.selectedNames()).toEqual(['Rectangle 1']);

    await harness.input.keyboard.press('Control+Z');
    await harness.editor.selectLayerPath(['Rectangle 1']);
    expect(await harness.editor.selectedNames()).toEqual(['Rectangle 1']);

    await harness.input.keyboard.press('Control+Shift+Z');
    await harness.editor.selectLayerPath(['Frame 1', 'Rectangle 1']);
    expect(await harness.editor.selectedNames()).toEqual(['Rectangle 1']);
  });

  for (const captureCase of [
    {
      target: 'Main Component',
      paintedNode: 'Default',
      viewportX: 500,
    },
    {
      target: 'Instance A',
      paintedNode: 'Instance A',
      viewportX: 0,
    },
  ] as const) {
    it(`FRAME-CAPTURE-002 — ${captureCase.target} paints identically in the first settled frame`, async () => {
      await harness.app.prepareScenario(
        'component-instance-property-overrides',
        {
          viewport: { x: captureCase.viewportX, y: 0, scale: 1 },
        },
      );
      await harness.editor.setPanels('closed');

      const targetBounds = await (
        await harness.editor.node(captureCase.target)
      ).bounds();
      const paintedBefore = await harness.editor.canvas.nodePixel(
        captureCase.paintedNode,
        { at: { x: 0.5, y: 0.75 } },
      );

      await harness.editor.selectTool('frame');
      const held = await harness.input.beginDragBoundsBy(
        anchorBounds({
          x: targetBounds.x - CAPTURE_PADDING,
          y: targetBounds.y - CAPTURE_PADDING,
        }),
        {
          x: targetBounds.width + CAPTURE_PADDING * 2,
          y: targetBounds.height + CAPTURE_PADDING * 2,
        },
      );
      try {
        await harness.editor.waitForSelectedNames(['Frame 1']);
        expectSamePixel(
          await harness.editor.canvas.nodePixel(captureCase.paintedNode, {
            at: { x: 0.5, y: 0.75 },
          }),
          paintedBefore,
          `${captureCase.target} must remain painted through the held transparent frame`,
        );
      } finally {
        await held.release();
      }

      await harness.editor.waitForSelectedNames(['Frame 1']);
      const firstSettledPaint = await harness.editor.canvas.nodePixel(
        captureCase.paintedNode,
        { at: { x: 0.5, y: 0.75 } },
      );
      expectSamePixel(
        firstSettledPaint,
        paintedBefore,
        `${captureCase.target} must not disappear in the first frame after release`,
      );
      await harness.editor.setPanels('open');
      expectSamePixel(
        await harness.editor.canvas.nodePixel(captureCase.paintedNode, {
          at: { x: 0.5, y: 0.75 },
        }),
        firstSettledPaint,
        `${captureCase.target} must remain painted after opening the inspector`,
      );
      await harness.editor.selectLayerPath(['Frame 1', captureCase.target]);
      expect(await harness.editor.selectedNames()).toEqual([
        captureCase.target,
      ]);
      expectSamePixel(
        await harness.editor.canvas.nodePixel(captureCase.paintedNode, {
          at: { x: 0.5, y: 0.75 },
        }),
        firstSettledPaint,
        `${captureCase.target} must remain painted after the hierarchy interaction`,
      );
    });
  }
});
