import {
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import type { Point, Rect } from '../../../harness/core/input/input.ts';
import type { E2ETarget } from '../../../harness/core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../../harness/core/wait.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
  type CanvasSamplePoint,
} from '../../../harness/editor/visual/canvasPixels.ts';
import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';

/**
 * Panned so the fixture clears the floating layers panel; scale 1 makes a
 * screen-pixel delta equal a document-unit delta.
 */
const VIEWPORT = { x: 200, y: 0, scale: 1 } as const;

/** A plain rect at the document root — 60,420, 120 x 80. */
const SENTINEL = 'History Sentinel';
const SENTINEL_COPY = 'History Sentinel 1';
/** An instance of `Main Component`'s Default variant — 380,40, 240 x 140. */
const INSTANCE = 'Instance A';
const INSTANCE_COPY = 'Instance A 1';

/**
 * Landings chosen EMPTY and clear of every snap target by well over
 * `SNAP_THRESHOLD` (6) — including the copy's own source, which a Duplicate
 * does not exclude. Moving fixture nodes eats this margin; re-derive it.
 */
const SENTINEL_DELTA = { x: 150, y: 20 } as const;
const INSTANCE_DELTA = { x: 40, y: 440 } as const;

/** One unit absorbs the pointer's rounding to whole screen pixels. */
const POSITION_TOLERANCE = 1;

/**
 * Sampled at the copy's centre, measured clear of editor chrome. If a colour
 * that is neither source nor canvas shows up, chrome moved over the sample:
 * re-derive the clearance rather than widening the tolerance.
 */
const COPY_SAMPLE_POINT: CanvasSamplePoint = { x: 0.5, y: 0.5 };
const COPY_PIXEL_TOLERANCE = 6;

/** The box a node's copy occupies once the gesture has carried it `delta`. */
function shiftedBy(bounds: Rect, delta: Point): Rect {
  return {
    x: bounds.x + delta.x,
    y: bounds.y + delta.y,
    width: bounds.width,
    height: bounds.height,
  };
}

/**
 * The source's colour, after checking the destination does not ALREADY render
 * it — otherwise the mid-drag assertion could pass with no copy drawn.
 */
async function expectedCopyAppearance(
  harness: Harness,
  name: string,
  sourceBounds: Rect,
  destination: Rect,
): Promise<CanvasPixel> {
  const sourcePixel = await harness.editor.canvas.rectPixel(
    sourceBounds,
    COPY_SAMPLE_POINT,
  );
  const destinationBefore = await harness.editor.canvas.rectPixel(
    destination,
    COPY_SAMPLE_POINT,
  );
  if (channelDistance(destinationBefore, sourcePixel) <= COPY_PIXEL_TOLERANCE) {
    throw new Error(
      `${name}'s drag destination already renders ${formatPixel(destinationBefore)}, which is indistinguishable from the node itself at ${formatPixel(sourcePixel)} — the mid-drag check could not fail`,
    );
  }
  return sourcePixel;
}

const UNDO_SHORTCUT = {
  web: 'Control+Z',
  macos: 'Meta+Z',
  ios: 'Meta+Z',
  android: 'Control+Z',
} satisfies Record<E2ETarget['os'], string>;

/**
 * Wait until the selected copy reports `from + delta` in the inspector.
 */
async function waitForMovedSelection(
  harness: Harness,
  from: Point,
  delta: Point,
): Promise<void> {
  const expected = { x: from.x + delta.x, y: from.y + delta.y };
  await waitUntilValue(
    async () => {
      try {
        return observedValue(await harness.editor.position());
      } catch (error: unknown) {
        // Only a stale reference (inspector mid-rebuild) is retried; anything
        // else is a real failure.
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (position) =>
      Math.abs(position.x - expected.x) <= POSITION_TOLERANCE &&
      Math.abs(position.y - expected.y) <= POSITION_TOLERANCE,
    {
      description: `the selected node to sit at ${JSON.stringify(expected)} within ${POSITION_TOLERANCE} unit`,
    },
  );
}

/**
 * One Option-drag, picking the source in the LAYERS panel (a canvas click would
 * pair with the press as a double-click). `watchTheCopy` HOLDS the pointer
 * across the sample, since the copy is only a preview ghost until release.
 */
async function optionDragDuplicate(
  harness: Harness,
  name: string,
  delta: Point,
  { copyName, watchTheCopy }: { copyName: string; watchTheCopy: boolean },
): Promise<void> {
  await harness.editor.selectLayerPath([name]);
  await harness.editor.waitForSelectedNames([name]);
  const source = await harness.editor.position();

  const sourceNode = await harness.editor.node(name);
  const gesture = { whileHolding: ['Alt'] } as const;

  if (watchTheCopy) {
    const sourceBounds = await sourceNode.bounds();
    const destination = shiftedBy(sourceBounds, delta);
    const expected = await expectedCopyAppearance(
      harness,
      name,
      sourceBounds,
      destination,
    );
    const held = await sourceNode.beginDragBy(delta, gesture);
    try {
      await harness.editor.canvas.waitForRectPixel(destination, expected, {
        at: COPY_SAMPLE_POINT,
        tolerance: COPY_PIXEL_TOLERANCE,
      });
    } finally {
      await held.release();
    }
  } else {
    // A complete program: its own final tick lifts the pointer, which on the
    // native pointer is a different path from the held-gesture release.
    await sourceNode.dragBy(delta, gesture);
  }

  await harness.editor.canvas.waitForNodeCount(name, 1);
  await harness.editor.canvas.waitForNodeCount(copyName, 1);
  await harness.editor.waitForSelectedNames([copyName]);
  await waitForMovedSelection(harness, source, delta);
}

describe('editor option drag duplication', () => {
  const harness = createHarness();

  it('DUP-DRAG-001 — Option-drag copies an ordinary node and an existing instance, and one Undo removes each copy', async () => {
    await harness.app.prepareScenario('component-instance-property-overrides', {
      viewport: VIEWPORT,
    });
    await harness.editor.setPanels('open');

    try {
      // An ordinary node, watched mid-drag. One Undo removing the copy proves
      // the gesture recorded exactly one history entry.
      await optionDragDuplicate(harness, SENTINEL, SENTINEL_DELTA, {
        copyName: SENTINEL_COPY,
        watchTheCopy: true,
      });
      await harness.input.keyboard.press(UNDO_SHORTCUT[harness.target.os]);
      await harness.editor.canvas.waitForNodeCount(SENTINEL_COPY, 0);
      await harness.editor.canvas.waitForNodeCount(SENTINEL, 1);

      // An EXISTING instance must copy as an instance of the same variant. No
      // mid-drag colour read: this landing sits partly behind the Editor tools
      // toolbar, and the sentinel already covers the preview.
      await optionDragDuplicate(harness, INSTANCE, INSTANCE_DELTA, {
        copyName: INSTANCE_COPY,
        watchTheCopy: false,
      });
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Instance options',
      );
      await (await harness.editor.property('Density')).waitForValue('Default');
      await harness.input.keyboard.press(UNDO_SHORTCUT[harness.target.os]);
      await harness.editor.canvas.waitForNodeCount(INSTANCE_COPY, 0);
      await harness.editor.canvas.waitForNodeCount(INSTANCE, 1);
    } finally {
      try {
        await harness.input.releaseAll();
      } catch {
        // Preserve the primary test failure if the driver is already gone.
      }
    }
  });
});
