import { waitForUniqueByAccessibleName } from '../../../harness/core/accessibility/element.ts';
import type { Point } from '../../../harness/core/input/input.ts';
import type { E2ETarget } from '../../../harness/core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../../../harness/core/wait.ts';
import type { Harness } from '../../../harness/index.ts';
import { createHarness } from '../../../harness/index.ts';

/**
 * The pan the component fixture's own specs use, and for the same reason: at
 * `x: 0` the fixture sits under the floating layers panel, so a press aimed at
 * a node's own geometry would land on chrome instead. Scale stays 1, which
 * makes a screen-pixel drag delta and a document-unit delta the same number.
 */
const VIEWPORT = { x: 200, y: 0, scale: 1 } as const;

/** A plain rect at the document root — 60,420, 120 x 80. */
const SENTINEL = 'History Sentinel';
/** An instance of `Main Component`'s Default variant — 380,40, 240 x 140. */
const INSTANCE = 'Instance A';

/**
 * Where each copy is dragged to, chosen so the landing is EMPTY and no snap
 * target sits within `SNAP_THRESHOLD` (6 document units) of an edge the copy
 * lands on. Option does not bypass snapping — that is Control — so a delta
 * chosen carelessly would be quietly corrected and the assertion below would be
 * measuring the snap rather than the gesture.
 *
 * The sentinel lands at 180,460 — clear of everything, and its left edge and
 * centre line coincide EXACTLY with the source it was copied from, so the only
 * snap candidates in range have offset zero and move nothing.
 *
 * The instance lands at 420,480 — below `Instance C` (ends at y 380) and left
 * of `Instance B` (starts at x 680) with 20 units to spare on each, rather than
 * the brief's 120,40 which would have dropped it on top of `Instance B`.
 */
const SENTINEL_DELTA = { x: 120, y: 40 } as const;
const INSTANCE_DELTA = { x: 40, y: 440 } as const;

/**
 * How far the committed copy may sit from the requested delta and still be it.
 * One unit absorbs the pointer's own rounding to whole screen pixels; anything
 * larger would be the gesture landing somewhere else.
 */
const POSITION_TOLERANCE = 1;

const UNDO_SHORTCUT = {
  web: 'Control+Z',
  macos: 'Meta+Z',
  ios: 'Meta+Z',
  android: 'Control+Z',
} satisfies Record<E2ETarget['os'], string>;

/**
 * Wait until the SELECTED node reports `from + delta` in the inspector.
 *
 * The selected node is the copy, and it is the only one of the two that can be
 * addressed at all once the duplicate lands: a copy keeps its source's name, so
 * every by-name lookup is ambiguous from here on and the panel — which speaks
 * for the selection — is what can still answer.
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
        // The inspector is rebuilt around the commit, so a read taken between
        // the two frames is an early observation rather than a wrong one. The
        // timeout still names whatever it last saw.
        return retryableObservation(error);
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
 * One Option-drag, from the layer that is about to be copied to the copy that
 * ends up selected in its place.
 *
 * The source is reached through the LAYERS panel rather than a canvas click,
 * deliberately: a click immediately before the drag's own press pairs with it
 * inside the double-click window, and on an instance that pair opens the
 * instance and selects the layer inside it.
 */
async function optionDragDuplicate(
  harness: Harness,
  name: string,
  delta: Point,
): Promise<void> {
  await harness.editor.selectLayerPath([name]);
  await harness.editor.waitForSelectedNames([name]);
  const source = await harness.editor.position();

  await (
    await harness.editor.node(name)
  ).dragBy(delta, { whileHolding: ['Alt'] });

  await harness.editor.canvas.waitForNodeCount(name, 2);
  // Exactly one node named `name` is selected — the copy. Two would report the
  // name twice, and the source alone would fail the placement wait below.
  await harness.editor.waitForSelectedNames([name]);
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
      // An ordinary node. One Undo taking the copy away is the whole point: it
      // is only true if the gesture recorded exactly one history entry.
      await optionDragDuplicate(harness, SENTINEL, SENTINEL_DELTA);
      await harness.input.keyboard.press(UNDO_SHORTCUT[harness.target.os]);
      await harness.editor.canvas.waitForNodeCount(SENTINEL, 1);

      // An EXISTING instance — the case a deep clone would get wrong. The copy
      // has to still be an instance of the same variant, not a detached frame
      // that happens to look like one.
      await optionDragDuplicate(harness, INSTANCE, INSTANCE_DELTA);
      await waitForUniqueByAccessibleName(
        harness.target,
        harness.automationProfile,
        'Instance options',
      );
      await (await harness.editor.property('Density')).waitForValue('Default');
      await harness.input.keyboard.press(UNDO_SHORTCUT[harness.target.os]);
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
