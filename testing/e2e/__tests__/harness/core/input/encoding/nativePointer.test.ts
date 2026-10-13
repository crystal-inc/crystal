import assert from 'node:assert/strict';
import test from 'node:test';

import { encodeNativePointerProgram } from '../../../../../harness/core/input/encoding/nativePointer.ts';
import { dragAndCancelGesture } from '../../../../../harness/core/input/gesture.ts';
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  viewportPoint,
  waitTick,
  wheelScroll,
} from '../../../../../harness/core/input/program.ts';

test('encodes pointer-only programs and preserves tick checkpoints and durations', () => {
  const encoded = encodeNativePointerProgram(
    createInputProgram('drag-through-checkpoints', [
      inputTick([pointerMove(viewportPoint(10, 20))], 40),
      inputTick([pointerDown('left')]),
      inputTick([pointerMove(viewportPoint(80, 90))], 120),
      waitTick(25),
      inputTick([pointerMove(viewportPoint(160, 180))], 240),
      inputTick([pointerUp('left')]),
    ]),
  );

  assert.deepEqual(encoded, {
    protocolVersion: 5,
    coordinateSpace: 'viewport-css-pixels',
    programId: 'drag-through-checkpoints',
    ticks: [
      {
        durationMs: 40,
        actions: [{ type: 'pointerMove', x: 10, y: 20 }],
      },
      {
        durationMs: 0,
        actions: [{ type: 'pointerDown', button: 'primary' }],
      },
      {
        durationMs: 120,
        actions: [{ type: 'pointerMove', x: 80, y: 90 }],
      },
      { durationMs: 25, actions: [] },
      {
        durationMs: 240,
        actions: [{ type: 'pointerMove', x: 160, y: 180 }],
      },
      {
        durationMs: 0,
        actions: [{ type: 'pointerUp', button: 'primary' }],
      },
    ],
  });
  assert.equal('requiredCapabilities' in encoded, false);
});

test('encodes Mac2 programs in explicit screen points without changing coordinates', () => {
  const encoded = encodeNativePointerProgram(
    createInputProgram('screen-click', [
      inputTick([pointerMove(viewportPoint(730, 330))]),
      inputTick([pointerDown('left')]),
      inputTick([pointerUp('left')]),
    ]),
    'screen-points',
  );

  assert.equal(encoded.coordinateSpace, 'screen-points');
  assert.deepEqual(encoded.ticks[0]?.actions, [
    { type: 'pointerMove', x: 730, y: 330 },
  ]);
});

test('maps left, middle, and right to stable semantic native buttons', () => {
  const encoded = encodeNativePointerProgram(
    createInputProgram('all-buttons', [
      inputTick([pointerDown('left')]),
      inputTick([pointerUp('left')]),
      inputTick([pointerDown('middle')]),
      inputTick([pointerUp('middle')]),
      inputTick([pointerDown('right')]),
      inputTick([pointerUp('right')]),
    ]),
  );

  assert.deepEqual(
    encoded.ticks.flatMap((tick) =>
      tick.actions.flatMap((action) =>
        'button' in action ? [action.button] : [],
      ),
    ),
    ['primary', 'primary', 'auxiliary', 'auxiliary', 'secondary', 'secondary'],
  );
});

test('encodes a matched physical modifier envelope as native modifier state actions', () => {
  const encoded = encodeNativePointerProgram(
    createInputProgram('shift-drag', [
      inputTick([keyDown('Shift')]),
      inputTick([pointerMove(viewportPoint(10, 20))], 40),
      inputTick([pointerDown('left')]),
      inputTick([pointerMove(viewportPoint(80, 90))], 120),
      inputTick([pointerUp('left')]),
      inputTick([keyUp('Shift')]),
    ]),
  );

  assert.deepEqual(encoded.ticks, [
    {
      durationMs: 0,
      actions: [{ type: 'modifierDown', modifier: 'shift' }],
    },
    {
      durationMs: 40,
      actions: [{ type: 'pointerMove', x: 10, y: 20 }],
    },
    {
      durationMs: 0,
      actions: [{ type: 'pointerDown', button: 'primary' }],
    },
    {
      durationMs: 120,
      actions: [{ type: 'pointerMove', x: 80, y: 90 }],
    },
    {
      durationMs: 0,
      actions: [{ type: 'pointerUp', button: 'primary' }],
    },
    {
      durationMs: 0,
      actions: [{ type: 'modifierUp', modifier: 'shift' }],
    },
  ]);
});

test('encodes Escape inside a native drag-and-cancel program', () => {
  const encoded = encodeNativePointerProgram(
    dragAndCancelGesture(viewportPoint(10, 20), viewportPoint(80, 90)),
  );

  assert.deepEqual(
    encoded.ticks.flatMap((tick) => tick.actions),
    [
      { type: 'pointerMove', x: 10, y: 20 },
      { type: 'pointerDown', button: 'primary' },
      { type: 'pointerMove', x: 80, y: 90 },
      { type: 'keyDown', key: 'escape' },
      { type: 'keyUp', key: 'escape' },
      { type: 'pointerUp', button: 'primary' },
    ],
  );
});

test('rejects unsupported non-modifier keys instead of claiming broad native keyboard support', () => {
  for (const key of ['Space', 'A']) {
    const program = createInputProgram(`unsupported-${key}`, [
      inputTick([keyDown(key)]),
      inputTick([pointerMove(viewportPoint(10, 20))]),
      inputTick([keyUp(key)]),
    ]);

    assert.throws(
      () => encodeNativePointerProgram(program),
      /native pointer.*unsupported capabilities: keyboard.*(?:Space|A).*physical key/i,
    );
  }
});

test('encodes native keyboard-only clipboard chords', () => {
  for (const key of ['c', 'v', 'x']) {
    const program = createInputProgram(`clipboard-${key}`, [
      inputTick([keyDown('Meta')]),
      inputTick([keyDown(key)]),
      inputTick([keyUp(key)]),
      inputTick([keyUp('Meta')]),
    ]);

    assert.deepEqual(encodeNativePointerProgram(program).ticks, [
      {
        durationMs: 0,
        actions: [{ type: 'modifierDown', modifier: 'meta' }],
      },
      { durationMs: 0, actions: [{ type: 'keyDown', key }] },
      { durationMs: 0, actions: [{ type: 'keyUp', key }] },
      {
        durationMs: 0,
        actions: [{ type: 'modifierUp', modifier: 'meta' }],
      },
    ]);
  }
});

test('encodes Meta+Z Undo through the physical native key route', () => {
  for (const key of ['z', 'Z']) {
    const program = createInputProgram('native-undo', [
      inputTick([keyDown('Meta')]),
      inputTick([keyDown(key)]),
      inputTick([keyUp(key)]),
      inputTick([keyUp('Meta')]),
    ]);
    assert.deepEqual(encodeNativePointerProgram(program).ticks, [
      { durationMs: 0, actions: [{ type: 'modifierDown', modifier: 'meta' }] },
      { durationMs: 0, actions: [{ type: 'keyDown', key: 'z' }] },
      { durationMs: 0, actions: [{ type: 'keyUp', key: 'z' }] },
      { durationMs: 0, actions: [{ type: 'modifierUp', modifier: 'meta' }] },
    ]);
  }
});

test('encodes wheel origin, signed pixel deltas, and tick duration', () => {
  const program = createInputProgram('wheel-only', [
    inputTick([wheelScroll(viewportPoint(2, 3), -60, 20)], 100),
  ]);
  assert.deepEqual(encodeNativePointerProgram(program).ticks, [
    {
      durationMs: 100,
      actions: [{ type: 'scroll', x: 2, y: 3, deltaX: -60, deltaY: 20 }],
    },
  ]);
});

test('rejects simultaneous modifier-pointer-wheel actions before native dispatch', () => {
  const program = createInputProgram('mixed-devices', [
    inputTick([
      keyDown('Shift'),
      pointerMove(viewportPoint(10, 20)),
      wheelScroll(viewportPoint(10, 20), 0, -15),
    ]),
    inputTick([keyUp('Shift')]),
  ]);

  assert.throws(
    () => encodeNativePointerProgram(program),
    /at most one native input action/i,
  );
});

for (const backwards of [false, true]) {
  test(`encodes native Option-${backwards ? 'Shift-' : ''}Tab without losing modifiers`, () => {
    const program = createInputProgram('focus-navigation', [
      inputTick([keyDown('Alt')]),
      ...(backwards ? [inputTick([keyDown('Shift')])] : []),
      inputTick([keyDown('Tab')]),
      inputTick([keyUp('Tab')]),
      ...(backwards ? [inputTick([keyUp('Shift')])] : []),
      inputTick([keyUp('Alt')]),
    ]);
    const encoded = encodeNativePointerProgram(program);
    assert.deepEqual(
      encoded.ticks.map((tick) => tick.actions),
      [
        [{ type: 'modifierDown', modifier: 'alt' }],
        ...(backwards ? [[{ type: 'modifierDown', modifier: 'shift' }]] : []),
        [{ type: 'keyDown', key: 'tab' }],
        [{ type: 'keyUp', key: 'tab' }],
        ...(backwards ? [[{ type: 'modifierUp', modifier: 'shift' }]] : []),
        [{ type: 'modifierUp', modifier: 'alt' }],
      ],
    );
  });
}
