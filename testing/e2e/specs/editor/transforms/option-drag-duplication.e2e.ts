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
 * WHAT THE COPY CAN SNAP TO is very nearly everything on the page, INCLUDING
 * THE NODE IT WAS COPIED FROM. `getSnapTargets(graph, anchorIds, excludeIds)`
 * asks two questions with two sets: the sources say where to LOOK, and a
 * Duplicate disqualifies NOTHING, because what it carries is a preview ghost the
 * committed graph cannot name. Both drags therefore see the same four root
 * nodes — `History Sentinel`, `Instance A`, `Instance B`, `Instance C` — each
 * offering left/centre/right and top/middle/bottom against the copy's own three
 * of each. `Main Component` is the one absentee, as an inert component set.
 *
 * So a copy has to clear its OWN source, and that is what bounds how much
 * clearance either delta can buy: the copy carries exactly the three lines per
 * axis its source has, so whatever the delta, some pair of them ends up no more
 * than half the source's own line spacing apart. The sentinel is 120 x 80, so
 * its verticals sit 60 apart and its horizontals 40 — a ceiling of 30 and 20,
 * reached at a delta of 30 modulo 60 and 20 modulo 40.
 *
 * The sentinel lands at 210,440, and takes both ceilings. On x its left edge is
 * 30 from the source's right at 180, and its own right is 50 from `Instance A`/
 * `Instance C`'s left at 380. On y each of its three lines is 20 from one of the
 * source's, and its top is 60 clear of `Instance C`'s bottom at 380. Against a
 * threshold of 6 that is five times over on one axis and better than three on
 * the other — as much as this geometry has to give.
 *
 * The instance lands at 420,480 — below `Instance C` (ends at y 380) and left
 * of `Instance B` (starts at x 680), nearest candidate 20 units on each axis,
 * rather than the brief's 120,40 which would have dropped it on top of
 * `Instance B`. Its own source becoming a target costs it nothing: `Instance A`
 * shares every vertical with `Instance C`, which was already a target, and its
 * horizontals are three hundred units above the landing.
 *
 * Both are clearances, not coincidences: moving a fixture node toward the copy
 * eats the margin directly, so re-derive from the geometry above rather than
 * preserving any particular edge alignment.
 */
const SENTINEL_DELTA = { x: 150, y: 20 } as const;
const INSTANCE_DELTA = { x: 40, y: 440 } as const;

/**
 * How far the committed copy may sit from the requested delta and still be it.
 * One unit absorbs the pointer's own rounding to whole screen pixels; anything
 * larger would be the gesture landing somewhere else.
 */
const POSITION_TOLERANCE = 1;

/**
 * Where inside the carried copy's own box its colour is read, and how far that
 * colour may sit from its source's.
 *
 * The centre, because the whole box has to be clear of editor chrome for the
 * reading to be about the canvas at all, and the centre is the point furthest
 * from anything that could creep in from an edge. MEASURED, at the web target's
 * 1200 x 661 usable viewport, the document sits at a fixed `+206,+42` from world
 * coordinates: the sentinel's copy occupies screen `416,482 120 x 80`, and the
 * nearest floating surfaces are the Editor tools toolbar at `367,595 466 x 48`
 * and the layers panel, which ends at x 276. So the sample lands at `476,522` —
 * 73 px above the toolbar, 200 px right of the panel, and with the copy's whole
 * box (bottom edge 562) above the toolbar as well. macOS is roomier still
 * (832 px tall, so the toolbar sits about 90 px lower) and the same numbers hold
 * with more slack — and on `macos-embedded` the sample is read out of the native
 * renderer, beneath the chrome entirely.
 *
 * The colour is not asserted as a literal. It is read off the SOURCE first and
 * the copy is required to match it, so the check states "the copy looks like
 * what it was copied from" rather than pinning a fixture's fill. Six is the
 * suite's default per-channel slack, and it is nowhere near tight here: the two
 * outcomes it separates are the sentinel's own `#D9D9D9` against bare
 * `#FAFAFA` canvas, thirty-three per channel apart.
 *
 * IF THIS EVER FAILS HAVING OBSERVED A COLOUR THAT IS NEITHER, an editor
 * surface has moved over the sample. That is what the instance's own destination
 * hits — see the phase below — and the fix is to re-derive the clearance above,
 * not to widen the tolerance.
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
 * What the copy must look like at its destination — read off the source, and
 * only after confirming the destination does not look like that ALREADY.
 *
 * Without the second half the mid-drag assertion could not fail: a destination
 * that happened to render the source's own colour would satisfy it with no copy
 * ever drawn. The deltas are chosen to land on empty canvas (see their own
 * note), and this is that choice checked rather than trusted.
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
 * ends up selected in its place — WITH THE COPY LOOKED AT while it is carried.
 *
 * The source is reached through the LAYERS panel rather than a canvas click,
 * deliberately: a click immediately before the drag's own press pairs with it
 * inside the double-click window, and on an instance that pair opens the
 * instance and selects the layer inside it.
 *
 * THE POINTER IS HELD ACROSS THE MID-DRAG SAMPLE, and that is the whole point
 * of taking it. A Duplicate's copy exists only as a `LocalScene` ghost carried
 * by a presence override until the pointer lifts, so once the gesture has ended
 * every observation here — the node count, the selection, the inspector's X/Y —
 * is reading the COMMITTED document, and all of them stayed true through a
 * regression in which the copy was invisible for the entire gesture and simply
 * appeared, correctly placed, on release. Sampling after the release reproduces
 * exactly that blind spot; sampling under the held pointer is the only thing
 * that says the user could SEE what they were dragging.
 *
 * The colour is read off the source before the press and required at the
 * destination during it. Both are read at the same relative point of the same
 * sized box, so what is compared is like with like whatever the node is.
 */
async function optionDragDuplicate(
  harness: Harness,
  name: string,
  delta: Point,
  { watchTheCopy }: { watchTheCopy: boolean },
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
    // ONE atomic gesture, not a held one released afterwards. A phase with
    // nothing to look at mid-drag gains nothing from the hold and would pay for
    // it: the held path ends through the transport's own release rather than
    // the program's own final tick, which on the native pointer is a different
    // code path for the same intent. Keeping this phase on the complete
    // program leaves the pointer-up it always had.
    await sourceNode.dragBy(delta, gesture);
  }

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
      // An ordinary node, and the phase that WATCHES the copy while it is
      // carried: a flat fill landing on a stretch of canvas measured clear of
      // every floating surface, which is what makes a colour read there a
      // reading of the document rather than of the editor.
      //
      // One Undo taking the copy away is the whole point of the rest: it is
      // only true if the gesture recorded exactly one history entry.
      await optionDragDuplicate(harness, SENTINEL, SENTINEL_DELTA, {
        watchTheCopy: true,
      });
      await harness.input.keyboard.press(UNDO_SHORTCUT[harness.target.os]);
      await harness.editor.canvas.waitForNodeCount(SENTINEL, 1);

      // An EXISTING instance — the case a deep clone would get wrong. The copy
      // has to still be an instance of the same variant, not a detached frame
      // that happens to look like one.
      //
      // NO MID-DRAG COLOUR READ HERE, and the reason is geometric rather than
      // a judgement about what is worth covering. This delta lands the copy at
      // screen `626,522 240 x 140`, and the Editor tools toolbar sits at
      // `367,595 466 x 48` — so the copy's lower half is BEHIND the toolbar and
      // a colour read there reads the toolbar. Measured: it returns opaque
      // white while the copy is being drawn correctly underneath. The clear
      // band that is left is about fifteen pixels tall, between the fixture's
      // caption box (which ends 54 px into the card) and the toolbar's top
      // edge, and a fifteen-pixel margin that moves with the window height is
      // not a thing to hang an assertion on. The sentinel above asks the same
      // question with room to spare, and the resolver it is asking about does
      // not know what kind of node it is carrying.
      await optionDragDuplicate(harness, INSTANCE, INSTANCE_DELTA, {
        watchTheCopy: false,
      });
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
