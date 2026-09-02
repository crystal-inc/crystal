import {
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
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
 * WHAT THE COPY CAN SNAP TO is a shorter list than it looks. `getSnapTargets`
 * takes the dragged ids as its EXCLUSION set, and a Duplicate passes its
 * SOURCE ids (see the `KNOWN LIMIT: A COPY DOES NOT SNAP TO ITS OWN SOURCE`
 * block in `CanvasNodeDragSession`), so the node a copy came from is absent
 * from the targets. `Main Component` is absent too, as an inert component set.
 * That leaves `Instance A`, `Instance B` and `Instance C` for the sentinel, and
 * `Instance B`, `Instance C` and `History Sentinel` for the instance —
 * left/centre/right against the same three of each target, and likewise
 * top/middle/bottom.
 *
 * The sentinel lands at 180,460, with the nearest candidate 80 units away on
 * BOTH axes (its right edge to `Instance A`/`Instance C`'s left at 380; its top
 * to `Instance C`'s bottom at 380). More than thirteen times the threshold, and
 * the roomier of the two deltas by a wide margin.
 *
 * The instance lands at 420,480 — below `Instance C` (ends at y 380) and left
 * of `Instance B` (starts at x 680), nearest candidate 20 units on each axis,
 * rather than the brief's 120,40 which would have dropped it on top of
 * `Instance B`.
 *
 * Both are clearances, not coincidences: moving a fixture node toward the copy
 * eats the margin directly, so re-derive from the geometry above rather than
 * preserving any particular edge alignment.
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
        // ONLY a stale reference is early. The inspector is rebuilt around the
        // commit, so a read can catch a reference mid-rebuild — that is the
        // wait working, and it is the same gate the harness's own waits use.
        // Anything else is a real failure and must surface as itself rather
        // than as a position that never arrived: an inspector that cannot show
        // X/Y for the copy is the bug, not a slow frame. The panel's other
        // early state — the position inputs not being mounted at all — cannot
        // reach here, because a selection is already settled upstream and it is
        // the selection the inspector describes.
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
