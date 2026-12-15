import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  beginDragGesture,
  clickGesture,
  doubleClickGesture,
  dragAndCancelGesture,
  dragByGesture,
  dragGesture,
  dragThroughGesture,
  longPressGesture,
  movePointerGesture,
  rightClickGesture,
  wheelGesture,
  type ClickOptions,
} from '../../../../harness/core/input/gesture.ts';
import {
  encodeW3cHeldInputProgram,
  encodeW3cInputProgram,
} from '../../../../harness/core/input/encoding/w3c.ts';
import { createInput } from '../../../../harness/core/input/input.ts';
import {
  requiredCapabilities,
  viewportPoint,
} from '../../../../harness/core/input/program.ts';
import {
  APPROACH_DURATION_MS,
  DOUBLE_CLICK_PAUSE_MS,
  DRAG_MAX_DURATION_MS,
  DRAG_MIN_DURATION_MS,
  DRAG_MS_PER_PIXEL,
  LONG_PRESS_HOLD_MS,
  WHEEL_SCROLL_DURATION_MS,
  dragDuration,
  dragThroughDurations,
} from '../../../../harness/core/input/motionProfile.ts';
import {
  CapabilityUnavailableError,
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import {
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';

const START = viewportPoint(140, 220);
const END = viewportPoint(260, 300);
const W3C_KEY = Object.freeze({
  Alt: '\uE00A',
  Control: '\uE009',
  Meta: '\uE03D',
  Shift: '\uE008',
  Space: '\uE00D',
  Escape: '\uE00C',
});

test('builds gestures from canonical program ticks and explicit wait ticks', () => {
  const source = readFileSync(
    new URL('../../../../harness/core/input/gesture.ts', import.meta.url),
    'utf8',
  );

  assert.match(source, /from ['"]\.\/program\.ts['"]/);
  assert.match(source, /\bcreateInputProgram\b/);
  assert.match(source, /\bwaitTick\(DOUBLE_CLICK_PAUSE_MS\)/);
  assert.match(source, /\bwaitTick\(LONG_PRESS_HOLD_MS\)/);
});

function source(
  program: ReturnType<typeof clickGesture>,
  type: 'key' | 'pointer' | 'wheel',
  held = false,
) {
  const result = (
    held ? encodeW3cHeldInputProgram(program) : encodeW3cInputProgram(program)
  ).find((candidate) => candidate.type === type);
  assert.ok(result, `missing ${type} source`);
  return result;
}

test('locks the named-gesture motion profile and clamps total drag duration', () => {
  assert.equal(APPROACH_DURATION_MS, 120);
  assert.equal(DRAG_MS_PER_PIXEL, 2);
  assert.equal(DRAG_MIN_DURATION_MS, 180);
  assert.equal(DRAG_MAX_DURATION_MS, 900);
  assert.equal(DOUBLE_CLICK_PAUSE_MS, 50);
  assert.equal(LONG_PRESS_HOLD_MS, 600);
  assert.equal(WHEEL_SCROLL_DURATION_MS, 100);
  assert.equal(dragDuration(viewportPoint(0, 0), viewportPoint(10, 0)), 180);
  assert.equal(
    dragDuration(viewportPoint(0, 0), viewportPoint(10_000, 0)),
    900,
  );
  assert.equal(dragDuration(viewportPoint(0, 0), viewportPoint(150, 0)), 300);
  assert.throws(
    () => dragDuration(viewportPoint(Number.NaN, 0), viewportPoint(1, 1)),
    /finite point/i,
  );
});

test('movePointerGesture approaches without pressing a button', () => {
  const program = movePointerGesture(START);

  assert.deepEqual(requiredCapabilities(program), ['pointer']);
  assert.deepEqual(source(program, 'pointer').actions, [
    {
      type: 'pointerMove',
      origin: 'viewport',
      x: 140,
      y: 220,
      duration: 120,
    },
  ]);
});

test('click, double-click, right-click, and long-press use fixed physical traces', () => {
  assert.deepEqual(source(clickGesture(START), 'pointer').actions, [
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerUp', button: 0 },
  ]);
  assert.deepEqual(source(doubleClickGesture(START), 'pointer').actions, [
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerUp', button: 0 },
    { type: 'pause', duration: 50 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerUp', button: 0 },
  ]);
  assert.deepEqual(source(rightClickGesture(START), 'pointer').actions, [
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 2 },
    { type: 'pointerUp', button: 2 },
  ]);
  assert.deepEqual(source(longPressGesture(START), 'pointer').actions, [
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pause', duration: 600 },
    { type: 'pointerUp', button: 0 },
  ]);
});

test('drag supports arbitrary viewport points, delta motion, and the middle button', () => {
  const drag = dragGesture(START, END);
  assert.deepEqual(source(drag, 'pointer').actions, [
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 260, y: 300, duration: 288 },
    { type: 'pointerUp', button: 0 },
  ]);

  assert.deepEqual(
    source(
      dragByGesture(START, { x: 120, y: 80 }, { button: 'middle' }),
      'pointer',
    ).actions,
    [
      {
        type: 'pointerMove',
        origin: 'viewport',
        x: 140,
        y: 220,
        duration: 120,
      },
      { type: 'pointerDown', button: 1 },
      {
        type: 'pointerMove',
        origin: 'viewport',
        x: 260,
        y: 300,
        duration: 288,
      },
      { type: 'pointerUp', button: 1 },
    ],
  );
});

test('beginDragGesture holds the pointer button and modifiers after the final move', () => {
  const program = beginDragGesture(START, END, {
    whileHolding: ['Shift', 'Control'],
  });

  assert.equal(program.id, 'held-drag');
  assert.throws(() => encodeW3cInputProgram(program), /still down/);
  assert.deepEqual(source(program, 'pointer', true).actions, [
    { type: 'pause', duration: 0 },
    { type: 'pause', duration: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 260, y: 300, duration: 288 },
  ]);
  assert.deepEqual(source(program, 'key', true).actions, [
    { type: 'keyDown', value: W3C_KEY.Shift },
    { type: 'keyDown', value: W3C_KEY.Control },
    { type: 'pause', duration: 0 },
    { type: 'pause', duration: 0 },
    { type: 'pause', duration: 0 },
  ]);
});

for (const heldKey of ['Shift', 'Alt', 'Meta', 'Control', 'Space'] as const) {
  test(`${heldKey} stays held throughout click, drag, and wheel sequences`, () => {
    for (const sequence of [
      clickGesture(START, { whileHolding: [heldKey] }),
      dragGesture(START, END, { whileHolding: [heldKey] }),
      wheelGesture(START, { deltaY: -120, whileHolding: [heldKey] }),
    ]) {
      const key = source(sequence, 'key');
      assert.equal(key.actions[0]?.type, 'keyDown');
      assert.equal(
        key.actions[0]?.type === 'keyDown' ? key.actions[0].value : undefined,
        W3C_KEY[heldKey],
      );
      assert.equal(key.actions.at(-1)?.type, 'keyUp');
      assert.equal(
        key.actions.length,
        source(
          sequence,
          requiredCapabilities(sequence).includes('scrollWheel')
            ? 'wheel'
            : 'pointer',
        ).actions.length,
      );
    }
  });
}

test('modifier wheel presses the key in a complete tick before scrolling', () => {
  const sequence = wheelGesture(START, {
    deltaY: -120,
    whileHolding: ['Meta'],
  });

  assert.deepEqual(source(sequence, 'key').actions, [
    { type: 'keyDown', value: W3C_KEY.Meta },
    { type: 'pause', duration: 0 },
    { type: 'keyUp', value: W3C_KEY.Meta },
  ]);
  assert.deepEqual(source(sequence, 'wheel').actions, [
    { type: 'pause', duration: 0 },
    {
      type: 'scroll',
      origin: 'viewport',
      x: 140,
      y: 220,
      deltaX: 0,
      deltaY: -120,
      duration: 100,
    },
    { type: 'pause', duration: 0 },
  ]);
});

test('multiple modifiers fully precede wheel and hover and release in reverse', () => {
  for (const [sequence, semanticSource] of [
    [
      wheelGesture(START, {
        deltaY: -120,
        whileHolding: ['Shift', 'Alt'],
      }),
      'wheel',
    ],
    [movePointerGesture(START, { whileHolding: ['Shift', 'Alt'] }), 'pointer'],
  ] as const) {
    assert.deepEqual(source(sequence, 'key').actions, [
      { type: 'keyDown', value: W3C_KEY.Shift },
      { type: 'keyDown', value: W3C_KEY.Alt },
      { type: 'pause', duration: 0 },
      { type: 'keyUp', value: W3C_KEY.Alt },
      { type: 'keyUp', value: W3C_KEY.Shift },
    ]);
    const semantic = source(sequence, semanticSource);
    assert.equal(semantic.actions.length, 5);
    assert.equal(semantic.actions[0]?.type, 'pause');
    assert.equal(semantic.actions[1]?.type, 'pause');
    assert.equal(
      semantic.actions[2]?.type,
      semanticSource === 'wheel' ? 'scroll' : 'pointerMove',
    );
    assert.equal(semantic.actions[3]?.type, 'pause');
    assert.equal(semantic.actions[4]?.type, 'pause');
  }
});

test('whileHolding removes repeated keys and rejects unsupported keys before compilation', () => {
  const sequence = clickGesture(START, {
    whileHolding: ['Shift', 'Shift', 'Alt'],
  });
  const key = source(sequence, 'key');
  assert.equal(
    key.actions.filter((action) => action.type === 'keyDown').length,
    2,
  );
  assert.throws(
    () => clickGesture(START, { whileHolding: ['Hyper' as 'Shift'] }),
    /unsupported held key.*Hyper/i,
  );
});

test('dragThrough allocates one clamped path duration proportionally', () => {
  const sequence = dragThroughGesture([
    viewportPoint(10, 10),
    viewportPoint(40, 10),
    viewportPoint(40, 50),
  ]);
  const pointer = source(sequence, 'pointer');

  assert.deepEqual(pointer.actions, [
    { type: 'pointerMove', origin: 'viewport', x: 10, y: 10, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 40, y: 10, duration: 77 },
    { type: 'pointerMove', origin: 'viewport', x: 40, y: 50, duration: 103 },
    { type: 'pointerUp', button: 0 },
  ]);
  const travelTotal = pointer.actions
    .slice(2, 4)
    .reduce(
      (total, action) =>
        total + (action.type === 'pointerMove' ? action.duration : 0),
      0,
    );
  assert.equal(travelTotal, DRAG_MIN_DURATION_MS);
});

test('dragThrough handles zero-length segments deterministically and requires a path', () => {
  const sequence = dragThroughGesture([
    viewportPoint(10, 10),
    viewportPoint(10, 10),
    viewportPoint(20, 10),
  ]);
  const moves = source(sequence, 'pointer').actions.filter(
    (action) => action.type === 'pointerMove',
  );
  assert.deepEqual(
    moves.map((move) => move.duration),
    [120, 0, 180],
  );
  assert.throws(() => dragThroughGesture([START]), /at least two points/i);
});

test('dragThrough keeps every rounded segment non-negative on long paths', () => {
  const points = Array.from({ length: 1_001 }, (_, x) => viewportPoint(x, 0));
  const durations = dragThroughDurations(points);

  assert.equal(
    durations.reduce((total, duration) => total + duration, 0),
    900,
  );
  assert.equal(
    durations.every((duration) => duration >= 0),
    true,
  );
});

test('dragAndCancel presses and releases Escape before pointer up', () => {
  const sequence = dragAndCancelGesture(START, END, {
    whileHolding: ['Shift'],
  });

  assert.deepEqual(source(sequence, 'key').actions, [
    { type: 'keyDown', value: W3C_KEY.Shift },
    { type: 'pause', duration: 0 },
    { type: 'pause', duration: 0 },
    { type: 'pause', duration: 0 },
    { type: 'keyDown', value: W3C_KEY.Escape },
    { type: 'keyUp', value: W3C_KEY.Escape },
    { type: 'pause', duration: 0 },
    { type: 'keyUp', value: W3C_KEY.Shift },
  ]);
  assert.deepEqual(source(sequence, 'pointer').actions, [
    { type: 'pause', duration: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 140, y: 220, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 260, y: 300, duration: 288 },
    { type: 'pause', duration: 0 },
    { type: 'pause', duration: 0 },
    { type: 'pointerUp', button: 0 },
    { type: 'pause', duration: 0 },
  ]);
});

test('modifier-wheel zoom compiles one synchronized key and wheel sequence', () => {
  const sequence = wheelGesture(START, {
    deltaY: -120,
    whileHolding: ['Meta'],
  });

  assert.deepEqual(requiredCapabilities(sequence), ['keyboard', 'scrollWheel']);
  assert.deepEqual(source(sequence, 'wheel').actions, [
    { type: 'pause', duration: 0 },
    {
      type: 'scroll',
      origin: 'viewport',
      x: 140,
      y: 220,
      deltaX: 0,
      deltaY: -120,
      duration: 100,
    },
    { type: 'pause', duration: 0 },
  ]);
});

test('named gesture options do not expose timing overrides', () => {
  if (false) {
    // @ts-expect-error Named click timing is owned by motionProfile.ts.
    clickGesture(START, { durationMs: 1 });
    // @ts-expect-error Named drag timing is owned by motionProfile.ts.
    dragGesture(START, END, { durationMs: 1 });
    // @ts-expect-error Viewport points cannot enter relative gesture options.
    const _options: ClickOptions = { at: START };
  }
});

test('pinch throws a typed capability error on a mouse-keyboard target', async () => {
  _setGlobal('browser', { isBidi: true }, false);

  for (const [target, automationProfile] of [
    [WEB_TARGET, WEB_CHROMIUM_PROFILE],
    [MACOS_TARGET, MACOS_MAC2_PROFILE],
  ] as const) {
    const input = createInput(target, automationProfile);
    await assert.rejects(
      input.pinch({ x: 100, y: 200, width: 80, height: 40 }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnavailableError);
        assert.equal(error.capability, 'multiTouch');
        assert.equal(error.targetId, target.id);
        assert.equal(error.name, 'CapabilityUnavailableError');
        return true;
      },
    );
  }
});
