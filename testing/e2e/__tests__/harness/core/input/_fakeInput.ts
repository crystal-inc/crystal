import type {
  BoundsDragOptions,
  ClickOptions,
  DragDestination,
  GestureOptions,
  Input,
  InputComposer,
  Point,
  PointerInput,
  Rect,
  RelativePoint,
  WheelOptions,
} from '../../../../harness/core/input/input.ts';
import { POINTER_AIM_QUESTION } from '../../../../harness/core/input/controlActivation.ts';
import type { PointerTargetActions } from '../../../../harness/editor/pointerTarget.ts';

function noopComposer(): InputComposer {
  const composer: InputComposer = {
    movePointerTo() {
      return composer;
    },
    movePointerToViewport() {
      return composer;
    },
    pointerDown() {
      return composer;
    },
    pointerUp() {
      return composer;
    },
    keyDown() {
      return composer;
    },
    keyUp() {
      return composer;
    },
    wheel() {
      return composer;
    },
    pause() {
      return composer;
    },
    async perform() {},
  };
  return composer;
}

/** Shared `PointerInput` test doubles for bounds-backed editor delegation. */
export function noopPointerInput(): PointerInput {
  return {
    async clickControl() {},
    async rightClickControl() {},
    async movePointerTo() {},
    async beginHover() {
      return { async release() {} };
    },
    async clickBounds() {},
    async doubleClick() {},
    async rightClick() {},
    async longPress() {},
    async dragBounds() {},
    async dragBoundsBy() {},
    async beginDragBoundsBy() {
      return { async release() {} };
    },
    async dragBoundsThrough() {},
    async dragBoundsAndCancel() {},
    async wheel() {},
    async pinch() {},
    sequence: noopComposer,
  };
}

export function noopInput(): Input {
  return {
    ...noopPointerInput(),
    keyboard: {
      async press() {},
      async pressSequence() {},
      async type() {},
    },
    async releaseAll() {},
  };
}

export type RecordedPointerCall =
  | Readonly<{ method: 'beginHover'; bounds: Rect; keys: readonly string[] }>
  | Readonly<{
      method: 'movePointerTo';
      bounds: Rect;
      at: RelativePoint | undefined;
    }>
  | Readonly<{
      method: 'clickBounds' | 'doubleClick' | 'rightClick' | 'longPress';
      bounds: Rect;
      options: ClickOptions | undefined;
    }>
  | Readonly<{
      method: 'dragBounds';
      bounds: Rect;
      options: Omit<BoundsDragOptions, 'bounds'>;
    }>
  | Readonly<{
      method: 'dragBoundsBy' | 'beginDragBoundsBy';
      bounds: Rect;
      delta: Point;
      options: GestureOptions | undefined;
    }>
  | Readonly<{
      method: 'dragBoundsThrough';
      bounds: Rect;
      points: readonly RelativePoint[];
      options: GestureOptions | undefined;
    }>
  | Readonly<{
      method: 'dragBoundsAndCancel';
      bounds: Rect;
      destination: DragDestination;
      options: GestureOptions | undefined;
    }>
  | Readonly<{
      method: 'wheel';
      bounds: Rect;
      options: WheelOptions;
    }>;

export interface RecordingPointerInput {
  readonly calls: RecordedPointerCall[];
  readonly input: PointerInput;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function recordingPointerInput(): RecordingPointerInput {
  const calls: RecordedPointerCall[] = [];
  const record = (call: RecordedPointerCall): void => {
    calls.push(deepFreeze(structuredClone(call)));
  };
  return {
    calls,
    input: {
      async clickControl() {},
      async rightClickControl() {},
      async movePointerTo(bounds, at) {
        record({ method: 'movePointerTo', bounds, at });
      },
      async beginHover(bounds, ...keys) {
        record({ method: 'beginHover', bounds, keys });
        return { async release() {} };
      },
      async clickBounds(bounds, options) {
        record({ method: 'clickBounds', bounds, options });
      },
      async doubleClick(bounds, options) {
        record({ method: 'doubleClick', bounds, options });
      },
      async rightClick(bounds, options) {
        record({ method: 'rightClick', bounds, options });
      },
      async longPress(bounds, options) {
        record({ method: 'longPress', bounds, options });
      },
      async dragBounds({ bounds, ...options }) {
        record({ method: 'dragBounds', bounds, options });
      },
      async dragBoundsBy(bounds, delta, options) {
        record({ method: 'dragBoundsBy', bounds, delta, options });
      },
      async beginDragBoundsBy(bounds, delta, options) {
        record({ method: 'beginDragBoundsBy', bounds, delta, options });
        return { async release() {} };
      },
      async dragBoundsThrough(bounds, points, options) {
        record({
          method: 'dragBoundsThrough',
          bounds,
          points,
          options,
        });
      },
      async dragBoundsAndCancel(bounds, destination, options) {
        record({
          method: 'dragBoundsAndCancel',
          bounds,
          destination,
          options,
        });
      },
      async wheel(bounds, options) {
        record({ method: 'wheel', bounds, options });
      },
      async pinch() {},
      sequence: noopComposer,
    },
  };
}

export const POINTER_TARGET_ACTION_COUNT = 11;

export async function exercisePointerTarget(
  target: PointerTargetActions,
): Promise<void> {
  await target.movePointerTo({ x: 0.1, y: 0.2 });
  await target.click({ at: { x: 0.2, y: 0.3 }, whileHolding: ['Shift'] });
  await target.doubleClick({ at: { x: 0.3, y: 0.4 } });
  await target.rightClick({ whileHolding: ['Alt'] });
  await target.longPress({ at: { x: 0.4, y: 0.5 } });
  await target.drag({
    from: { x: 0.1, y: 0.2 },
    to: { x: 0.8, y: 0.9 },
    button: 'middle',
  });
  await target.dragBy({ x: 12, y: -4 }, { whileHolding: ['Meta'] });
  const held = await target.beginDragBy(
    { x: 18, y: 7 },
    { whileHolding: ['Control'] },
  );
  await held.release();
  await target.dragThrough(
    [
      { x: 0.1, y: 0.1 },
      { x: 0.5, y: 0.6 },
      { x: 0.9, y: 0.8 },
    ],
    { button: 'right' },
  );
  await target.dragAndCancel(
    { to: { x: 0.75, y: 0.25 } },
    { whileHolding: ['Control'] },
  );
  await target.wheel({
    deltaX: 20,
    deltaY: -30,
    at: { x: 0.6, y: 0.7 },
    whileHolding: ['Space'],
  });
}

export function expectedPointerTargetCalls(
  bounds: readonly Rect[],
): readonly RecordedPointerCall[] {
  if (bounds.length !== POINTER_TARGET_ACTION_COUNT) {
    throw new Error(
      `Expected ${POINTER_TARGET_ACTION_COUNT} bounds, received ${bounds.length}`,
    );
  }
  return [
    {
      method: 'movePointerTo',
      bounds: bounds[0] as Rect,
      at: { x: 0.1, y: 0.2 },
    },
    {
      method: 'clickBounds',
      bounds: bounds[1] as Rect,
      options: { at: { x: 0.2, y: 0.3 }, whileHolding: ['Shift'] },
    },
    {
      method: 'doubleClick',
      bounds: bounds[2] as Rect,
      options: { at: { x: 0.3, y: 0.4 } },
    },
    {
      method: 'rightClick',
      bounds: bounds[3] as Rect,
      options: { whileHolding: ['Alt'] },
    },
    {
      method: 'longPress',
      bounds: bounds[4] as Rect,
      options: { at: { x: 0.4, y: 0.5 } },
    },
    {
      method: 'dragBounds',
      bounds: bounds[5] as Rect,
      options: {
        from: { x: 0.1, y: 0.2 },
        to: { x: 0.8, y: 0.9 },
        button: 'middle',
      },
    },
    {
      method: 'dragBoundsBy',
      bounds: bounds[6] as Rect,
      delta: { x: 12, y: -4 },
      options: { whileHolding: ['Meta'] },
    },
    {
      method: 'beginDragBoundsBy',
      bounds: bounds[7] as Rect,
      delta: { x: 18, y: 7 },
      options: { whileHolding: ['Control'] },
    },
    {
      method: 'dragBoundsThrough',
      bounds: bounds[8] as Rect,
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.5, y: 0.6 },
        { x: 0.9, y: 0.8 },
      ],
      options: { button: 'right' },
    },
    {
      method: 'dragBoundsAndCancel',
      bounds: bounds[9] as Rect,
      destination: { to: { x: 0.75, y: 0.25 } },
      options: { whileHolding: ['Control'] },
    },
    {
      method: 'wheel',
      bounds: bounds[10] as Rect,
      options: {
        deltaX: 20,
        deltaY: -30,
        at: { x: 0.6, y: 0.7 },
        whileHolding: ['Space'],
      },
    },
  ];
}

// ── A fake DOM element the pointer is aimed at ──────────────────────────────

/**
 * Control activation asks a web (or embedded) element TWO things through the
 * same `execute` channel: its bounds, and what the pointer would hit at them.
 * A fake that answers its bounds to both reports an obstruction that is not
 * there, so every fake element a pointer is aimed at branches on the question.
 *
 * The question arrives as the argument named by
 * {@link POINTER_AIM_QUESTION}; the answer below says the point is the
 * control's own.
 */
export function isPointerAimQuestion(question: unknown): boolean {
  return question === POINTER_AIM_QUESTION;
}

/** What a fake DOM answers when nothing is between the pointer and the control. */
export function unobstructedAim(
  bounds: Rect,
  at: RelativePoint = { x: 0.5, y: 0.5 },
): string {
  return JSON.stringify({
    point: {
      x: bounds.x + bounds.width * at.x,
      y: bounds.y + bounds.height * at.y,
    },
  });
}
