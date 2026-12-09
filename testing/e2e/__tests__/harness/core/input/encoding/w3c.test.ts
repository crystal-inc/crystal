import assert from 'node:assert/strict';
import test from 'node:test';

import {
  encodeW3cInputProgram,
  type W3cInputSource,
} from '../../../../../harness/core/input/encoding/w3c.ts';
import { dragThroughGesture } from '../../../../../harness/core/input/gesture.ts';
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  typedCharacterDown,
  typedCharacterUp,
  viewportPoint,
  waitTick,
  wheelScroll,
} from '../../../../../harness/core/input/program.ts';

const W3C_KEY = {
  Alt: '\uE00A',
  Control: '\uE009',
  Meta: '\uE03D',
  Shift: '\uE008',
  Space: '\uE00D',
  Enter: '\uE007',
  Tab: '\uE004',
  Escape: '\uE00C',
  Backspace: '\uE003',
  Delete: '\uE017',
  ArrowLeft: '\uE012',
  ArrowRight: '\uE014',
  ArrowUp: '\uE013',
  ArrowDown: '\uE015',
  F2: '\uE032',
} as const;

function encode(
  id: string,
  ticks: Parameters<typeof createInputProgram>[1],
): readonly W3cInputSource[] {
  return encodeW3cInputProgram(createInputProgram(id, ticks));
}

test('emits stable key, pointer, and wheel sources in W3C order', () => {
  const sources = encode('all-sources', [
    inputTick([
      keyDown('A'),
      pointerMove(viewportPoint(8, 13)),
      wheelScroll(viewportPoint(21, 34), 5, -8),
    ]),
    inputTick([keyUp('A')]),
  ]);

  assert.deepEqual(
    sources.map(({ type, id }) => ({ type, id })),
    [
      { type: 'key', id: 'crystal-keyboard' },
      { type: 'pointer', id: 'crystal-mouse' },
      { type: 'wheel', id: 'crystal-wheel' },
    ],
  );
  assert.deepEqual(sources[1], {
    type: 'pointer',
    id: 'crystal-mouse',
    parameters: { pointerType: 'mouse' },
    actions: [
      {
        type: 'pointerMove',
        origin: 'viewport',
        x: 8,
        y: 13,
        duration: 0,
      },
      { type: 'pause', duration: 0 },
    ],
  });
});

test('maps every supported physical named key and normalizes alphanumerics', () => {
  const keys = [
    'Alt',
    'Control',
    'Meta',
    'Shift',
    'Space',
    'Enter',
    'Tab',
    'Escape',
    'Backspace',
    'Delete',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'F2',
    'A',
    '7',
  ] as const;
  const ticks = keys.flatMap((key) => [
    inputTick([keyDown(key)]),
    inputTick([keyUp(key)]),
  ]);
  const keySource = encode('physical-keys', ticks)[0];
  assert.equal(keySource?.type, 'key');
  if (keySource?.type !== 'key') return;

  assert.deepEqual(
    keySource.actions.map((action) =>
      action.type === 'pause' ? undefined : action.value,
    ),
    [
      W3C_KEY.Alt,
      W3C_KEY.Alt,
      W3C_KEY.Control,
      W3C_KEY.Control,
      W3C_KEY.Meta,
      W3C_KEY.Meta,
      W3C_KEY.Shift,
      W3C_KEY.Shift,
      W3C_KEY.Space,
      W3C_KEY.Space,
      W3C_KEY.Enter,
      W3C_KEY.Enter,
      W3C_KEY.Tab,
      W3C_KEY.Tab,
      W3C_KEY.Escape,
      W3C_KEY.Escape,
      W3C_KEY.Backspace,
      W3C_KEY.Backspace,
      W3C_KEY.Delete,
      W3C_KEY.Delete,
      W3C_KEY.ArrowLeft,
      W3C_KEY.ArrowLeft,
      W3C_KEY.ArrowRight,
      W3C_KEY.ArrowRight,
      W3C_KEY.ArrowUp,
      W3C_KEY.ArrowUp,
      W3C_KEY.ArrowDown,
      W3C_KEY.ArrowDown,
      W3C_KEY.F2,
      W3C_KEY.F2,
      'a',
      'a',
      '7',
      '7',
    ],
  );
  assert.throws(
    () =>
      encode('unsupported-physical-key', [
        inputTick([keyDown('Hyper')]),
        inputTick([keyUp('Hyper')]),
      ]),
    /unsupported key.*Hyper/i,
  );
});

test('preserves typed Unicode and rejects WebDriver-reserved private-use keys', () => {
  const sources = encode('typed-characters', [
    inputTick([typedCharacterDown('A')]),
    inputTick([typedCharacterUp('A')]),
    inputTick([typedCharacterDown(' ')]),
    inputTick([typedCharacterUp(' ')]),
    inputTick([typedCharacterDown('/')]),
    inputTick([typedCharacterUp('/')]),
    inputTick([typedCharacterDown('😀')]),
    inputTick([typedCharacterUp('😀')]),
    inputTick([typedCharacterDown('\uE05E')]),
    inputTick([typedCharacterUp('\uE05E')]),
  ]);

  assert.deepEqual(sources, [
    {
      type: 'key',
      id: 'crystal-keyboard',
      actions: [
        { type: 'keyDown', value: 'A' },
        { type: 'keyUp', value: 'A' },
        { type: 'keyDown', value: ' ' },
        { type: 'keyUp', value: ' ' },
        { type: 'keyDown', value: '/' },
        { type: 'keyUp', value: '/' },
        { type: 'keyDown', value: '😀' },
        { type: 'keyUp', value: '😀' },
        { type: 'keyDown', value: '\uE05E' },
        { type: 'keyUp', value: '\uE05E' },
      ],
    },
  ]);

  for (const character of ['\uE000', '\uE003', '\uE017', '\uE03D', '\uE05D']) {
    assert.throws(
      () =>
        encode('reserved-webdriver-key', [
          inputTick([typedCharacterDown(character)]),
          inputTick([typedCharacterUp(character)]),
        ]),
      /reserved WebDriver.*typed character/i,
    );
  }
});

test('maps semantic pointer button names to W3C button numbers', () => {
  const pointer = encode('button-map', [
    inputTick([pointerDown('left')]),
    inputTick([pointerUp('left')]),
    inputTick([pointerDown('middle')]),
    inputTick([pointerUp('middle')]),
    inputTick([pointerDown('right')]),
    inputTick([pointerUp('right')]),
  ])[0];

  assert.equal(pointer?.type, 'pointer');
  assert.deepEqual(pointer?.actions, [
    { type: 'pointerDown', button: 0 },
    { type: 'pointerUp', button: 0 },
    { type: 'pointerDown', button: 1 },
    { type: 'pointerUp', button: 1 },
    { type: 'pointerDown', button: 2 },
    { type: 'pointerUp', button: 2 },
  ]);
});

test('transposes canonical ticks with one action per participating source', () => {
  const sources = encode('synchronized', [
    inputTick([keyDown('Shift'), pointerMove(viewportPoint(100, 100))], 120),
    inputTick([pointerDown('left')]),
    inputTick([pointerMove(viewportPoint(300, 220))], 400),
    inputTick([pointerUp('left')]),
    inputTick([keyUp('Shift')]),
  ]);

  assert.deepEqual(
    sources.map((source) => source.actions.length),
    [5, 5],
  );
  assert.deepEqual(sources, [
    {
      type: 'key',
      id: 'crystal-keyboard',
      actions: [
        { type: 'keyDown', value: W3C_KEY.Shift },
        { type: 'pause', duration: 0 },
        { type: 'pause', duration: 0 },
        { type: 'pause', duration: 0 },
        { type: 'keyUp', value: W3C_KEY.Shift },
      ],
    },
    {
      type: 'pointer',
      id: 'crystal-mouse',
      parameters: { pointerType: 'mouse' },
      actions: [
        {
          type: 'pointerMove',
          origin: 'viewport',
          x: 100,
          y: 100,
          duration: 120,
        },
        { type: 'pointerDown', button: 0 },
        {
          type: 'pointerMove',
          origin: 'viewport',
          x: 300,
          y: 220,
          duration: 400,
        },
        { type: 'pointerUp', button: 0 },
        { type: 'pause', duration: 0 },
      ],
    },
  ]);
});

test('preserves an actionless canonical wait with its exact positive duration', () => {
  const sources = encode('exact-wait', [
    inputTick([keyDown('Shift'), pointerMove(viewportPoint(10, 20))]),
    waitTick(67),
    inputTick([keyUp('Shift')]),
  ]);

  for (const source of sources) {
    assert.deepEqual(source.actions[1], { type: 'pause', duration: 67 });
  }
  assert.equal(
    Math.max(
      ...sources.map((source) => {
        const action = source.actions[1];
        return action?.type === 'pause' ? action.duration : 0;
      }),
    ),
    67,
  );
});

test('expands a positive-duration immediate-only tick into action then exact wait', () => {
  const sources = encode('timed-immediate', [
    inputTick([keyDown('Shift'), pointerDown('right')], 53),
    inputTick([keyUp('Shift'), pointerUp('right')]),
  ]);

  assert.deepEqual(sources, [
    {
      type: 'key',
      id: 'crystal-keyboard',
      actions: [
        { type: 'keyDown', value: W3C_KEY.Shift },
        { type: 'pause', duration: 53 },
        { type: 'keyUp', value: W3C_KEY.Shift },
      ],
    },
    {
      type: 'pointer',
      id: 'crystal-mouse',
      parameters: { pointerType: 'mouse' },
      actions: [
        { type: 'pointerDown', button: 2 },
        { type: 'pause', duration: 53 },
        { type: 'pointerUp', button: 2 },
      ],
    },
  ]);
});

test('keeps immediate actions mixed with timed move and wheel in one W3C tick', () => {
  const sources = encode('mixed-timed', [
    inputTick(
      [
        keyDown('Shift'),
        pointerMove(viewportPoint(10, 20)),
        wheelScroll(viewportPoint(30, 40), 5, -8),
      ],
      79,
    ),
    inputTick([keyUp('Shift')]),
  ]);

  assert.equal(sources[0]?.actions.length, 2);
  assert.deepEqual(sources[0]?.actions[0], {
    type: 'keyDown',
    value: W3C_KEY.Shift,
  });
  assert.deepEqual(sources[1]?.actions[0], {
    type: 'pointerMove',
    origin: 'viewport',
    x: 10,
    y: 20,
    duration: 79,
  });
  assert.deepEqual(sources[2]?.actions[0], {
    type: 'scroll',
    origin: 'viewport',
    x: 30,
    y: 40,
    deltaX: 5,
    deltaY: -8,
    duration: 79,
  });
});

test('preserves every dragThrough checkpoint and its allocated duration', () => {
  const sources = encodeW3cInputProgram(
    dragThroughGesture([
      viewportPoint(10, 10),
      viewportPoint(40, 10),
      viewportPoint(40, 50),
    ]),
  );
  const pointer = sources.find((source) => source.type === 'pointer');

  assert.deepEqual(pointer?.actions, [
    { type: 'pointerMove', origin: 'viewport', x: 10, y: 10, duration: 120 },
    { type: 'pointerDown', button: 0 },
    { type: 'pointerMove', origin: 'viewport', x: 40, y: 10, duration: 77 },
    { type: 'pointerMove', origin: 'viewport', x: 40, y: 50, duration: 103 },
    { type: 'pointerUp', button: 0 },
  ]);
});

test('returns ordinary typed wire objects without runtime freezing', () => {
  const sources = encode('ordinary-objects', [
    inputTick([pointerMove(viewportPoint(1, 2))]),
  ]);
  const pointer = sources[0];

  assert.equal(Object.isFrozen(sources), false);
  assert.equal(Object.isFrozen(pointer), false);
  assert.equal(Object.isFrozen(pointer?.actions), false);
  assert.equal(Object.isFrozen(pointer?.actions[0]), false);
  if (pointer?.type === 'pointer') {
    assert.equal(Object.isFrozen(pointer.parameters), false);
  }
});
