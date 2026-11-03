import { screenRectMatches } from '../core/input/geometry.ts';
import {
  waitForAbsentByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type { HeldKey } from '../core/input/program.ts';
import type { HeldPointerGesture, Point, Rect } from '../core/input/input.ts';
import { observedValue, waitUntilValue } from '../core/wait.ts';
import type { Harness } from '../index.ts';
import type { EditorHandle } from './handles.ts';
import { clearFocusedField } from '../core/input/clearFocusedField.ts';
import { inputAdapterKey } from '../core/runtime/adapters.ts';
import {
  channelDistance,
  formatPixel,
  type CanvasPixel,
} from './visual/canvasPixels.ts';

/**
 * The on-canvas Auto Layout controls of a selected frame, driven the way a user
 * drives them: the spacing knobs the accessibility mirror names
 * (`<frame> — left padding handle`, `<frame> — gap 1 handle`, …), their inline
 * value input, and the canvas pixels that show a live preview no model
 * observation can see yet.
 */
export type SpacingKnob =
  | 'left padding'
  | 'right padding'
  | 'top padding'
  | 'bottom padding'
  | 'gap'
  | `gap ${number}`
  | 'row gap';

export type ResizeEdge = 'left' | 'right' | 'top' | 'bottom';

/** How an inline spacing value is settled after typing it. */
export type InlineSpacingFinish = 'Enter' | 'Escape' | 'click-frame';

type CanvasHarness = Pick<
  Harness,
  'editor' | 'input' | 'target' | 'automationProfile'
>;

/** The inline input a click on this knob opens, named for what it edits. */
function inlineInputName(knob: SpacingKnob): string {
  if (knob.endsWith('padding')) return 'Auto layout padding';
  return knob === 'row gap' ? 'Auto layout row gap' : 'Auto layout gap';
}
/** Differences below this are the renderer's own rounding, not a change. */
const CHANGED_PIXEL_DISTANCE = 6;

function knobName(frame: string, knob: SpacingKnob): string {
  return `${frame} — ${knob} handle`;
}

/** The named spacing knob of the selected Auto Layout frame. */
export function spacingKnob(
  harness: CanvasHarness,
  frame: string,
  knob: SpacingKnob,
): Promise<EditorHandle> {
  return harness.editor.handle(knobName(frame, knob));
}

/** Drag a spacing knob by a screen delta, optionally holding modifiers. */
export async function dragSpacingKnob(
  harness: CanvasHarness,
  frame: string,
  knob: SpacingKnob,
  delta: Point,
  whileHolding: readonly HeldKey[] = [],
): Promise<void> {
  await (
    await spacingKnob(harness, frame, knob)
  ).dragBy(delta, {
    whileHolding,
  });
}

/** Drag a spacing knob, then press Escape before releasing it. */
export async function cancelSpacingKnobDrag(
  harness: CanvasHarness,
  frame: string,
  knob: SpacingKnob,
  delta: Point,
): Promise<void> {
  await (await spacingKnob(harness, frame, knob)).dragAndCancel({ by: delta });
}

/** Wait until the frame no longer offers this knob (e.g. an Auto gap). */
export async function waitForNoSpacingKnob(
  harness: CanvasHarness,
  frame: string,
  knob: SpacingKnob,
): Promise<void> {
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    knobName(frame, knob),
  );
}

/**
 * Click a spacing knob, type `value` into the inline input it opens, and settle
 * it: Enter, Escape, or a press on the frame's own empty area to the right of
 * its content. Returns once the inline input is gone.
 */
export async function editSpacingInline(
  harness: CanvasHarness,
  frame: string,
  knob: SpacingKnob,
  value: number,
  finish: InlineSpacingFinish,
): Promise<void> {
  const inputName = inlineInputName(knob);
  await (await spacingKnob(harness, frame, knob)).click();
  await waitForUniqueByAccessibleName(
    harness.target,
    harness.automationProfile,
    inputName,
  );
  const field = await harness.editor.property(inputName);
  await clearFocusedField(
    harness.input,
    inputAdapterKey(harness.target, harness.automationProfile, 'pointer'),
    () => field.value(),
    async () => observedValue(await field.value()),
    'inline spacing value',
  );
  await harness.input.keyboard.type(String(value));
  if (finish === 'click-frame') {
    await (await harness.editor.node(frame)).click({ at: { x: 0.9, y: 0.25 } });
  } else {
    await harness.input.keyboard.press(finish);
  }
  await waitForAbsentByAccessibleName(
    harness.target,
    harness.automationProfile,
    inputName,
  );
}

async function bounds(harness: CanvasHarness, name: string): Promise<Rect> {
  return (await harness.editor.node(name)).bounds();
}

/** The centre of a node's current box on screen. */
export async function nodeCentre(
  harness: CanvasHarness,
  name: string,
): Promise<Point> {
  const box = await bounds(harness, name);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Wait for projected screen geometry, allowing only subpixel representation error. */
export async function waitForNodeBounds(
  harness: CanvasHarness,
  name: string,
  expected: Partial<Rect>,
): Promise<Rect> {
  return waitUntilValue(
    async () => observedValue(await bounds(harness, name)),
    (box) => screenRectMatches(box, expected),
    {
      description: `${JSON.stringify(name)} bounds to match ${JSON.stringify(expected)}`,
    },
  );
}

/**
 * A screen point inside the gap between two flow siblings: centred on the axis
 * that separates them, `across` of the way along the other (0.5 = the middle,
 * where the gap knob sits).
 */
export async function gapPoint(
  harness: CanvasHarness,
  first: string,
  second: string,
  across = 0.5,
): Promise<Point> {
  const a = await bounds(harness, first);
  const b = await bounds(harness, second);
  const horizontalGap = b.x - (a.x + a.width);
  const verticalGap = b.y - (a.y + a.height);
  if (horizontalGap <= 0 && verticalGap <= 0) {
    throw new Error(
      `${JSON.stringify(first)} and ${JSON.stringify(second)} have no gap between them`,
    );
  }
  return horizontalGap >= verticalGap
    ? { x: a.x + a.width + horizontalGap / 2, y: a.y + a.height * across }
    : { x: a.x + a.width * across, y: a.y + a.height + verticalGap / 2 };
}

/** A point just outside the frame, below it, where the pointer hovers nothing of it. */
export async function pointBelow(
  harness: CanvasHarness,
  name: string,
): Promise<Point> {
  const box = await bounds(harness, name);
  return { x: box.x + box.width / 2, y: box.y + box.height + 20 };
}

/** A 2px target whose centre is exactly `point`, for the bounds-based input. */
function pointRect(point: Point): Rect {
  return { x: point.x - 1, y: point.y - 1, width: 2, height: 2 };
}

/** Move the pointer to a screen point without pressing. */
export async function hoverPoint(
  harness: CanvasHarness,
  point: Point,
): Promise<void> {
  await harness.input.movePointerTo(pointRect(point));
}

/** Press on a screen point and drag it by `delta` (an ordinary canvas drag). */
export async function dragFromPoint(
  harness: CanvasHarness,
  point: Point,
  delta: Point,
): Promise<void> {
  await harness.input.dragBoundsBy(pointRect(point), delta);
}

/** The colour at one screen point, remembered to compare against later. */
export interface CanvasMark {
  readonly point: Point;
  readonly pixel: CanvasPixel;
}

export async function markCanvas(
  harness: CanvasHarness,
  point: Point,
): Promise<CanvasMark> {
  return Object.freeze({
    point: Object.freeze({ ...point }),
    pixel: await harness.editor.canvas.pointPixel(point),
  });
}

async function waitForMark(
  harness: CanvasHarness,
  mark: CanvasMark,
  changed: boolean,
): Promise<CanvasPixel> {
  return waitUntilValue(
    async () =>
      observedValue(await harness.editor.canvas.pointPixel(mark.point)),
    (pixel) =>
      channelDistance(pixel, mark.pixel) >= CHANGED_PIXEL_DISTANCE === changed,
    {
      description: `canvas at ${JSON.stringify(mark.point)} to ${changed ? 'change from' : 'return to'} ${formatPixel(mark.pixel)}`,
    },
  );
}

/** Wait until the canvas at the mark renders something else. */
export function waitForCanvasChange(
  harness: CanvasHarness,
  mark: CanvasMark,
): Promise<CanvasPixel> {
  return waitForMark(harness, mark, true);
}

/** Wait until the canvas at the mark renders its remembered colour again. */
export function waitForCanvasRestored(
  harness: CanvasHarness,
  mark: CanvasMark,
): Promise<CanvasPixel> {
  return waitForMark(harness, mark, false);
}

/**
 * Press a resize handle of the selected node and move it by `delta` WITHOUT
 * releasing, so the live preview can be observed; `release()` commits it.
 */
export async function beginResize(
  harness: CanvasHarness,
  node: string,
  edge: ResizeEdge,
  delta: Point,
): Promise<HeldPointerGesture> {
  return (
    await harness.editor.handle(`${node} — ${edge} resize handle`)
  ).beginDragBy(delta);
}
