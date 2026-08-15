import { expect } from '@wdio/globals';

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
    await harness.editor.waitForSelectedNames(['Rectangle']);
    await harness.editor.selectLayerPath(['Rectangle']);
    const rectangleBefore = await harness.editor.canvas.nodePixel('Rectangle');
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
      await harness.editor.waitForSelectedNames(['Frame']);
      const heldContent = await harness.editor.canvas.nodePixel('Frame', {
        at: { x: 0.5, y: 0.5 },
      });
      const heldBody = await harness.editor.canvas.nodePixel('Frame', {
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

    await harness.editor.waitForSelectedNames(['Frame']);
    const releasedBody = await harness.editor.canvas.nodePixel('Frame', {
      at: { x: 0.15, y: 0.15 },
    });
    expectDifferentPixel(
      releasedBody,
      backgroundBefore,
      'the released frame must reveal its authored fill',
    );
    await harness.editor.selectLayerPath(['Frame', 'Rectangle']);
    expect(await harness.editor.selectedNames()).toEqual(['Rectangle']);

    await harness.input.keyboard.press('Control+Z');
    await harness.editor.selectLayerPath(['Rectangle']);
    expect(await harness.editor.selectedNames()).toEqual(['Rectangle']);

    await harness.input.keyboard.press('Control+Shift+Z');
    await harness.editor.selectLayerPath(['Frame', 'Rectangle']);
    expect(await harness.editor.selectedNames()).toEqual(['Rectangle']);
  });
});
