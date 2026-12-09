import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  requiredCapabilities,
  typedCharacterDown,
  typedCharacterUp,
  viewportPoint,
  waitTick,
  wheelScroll,
  type InputAction,
} from '../../../../harness/core/input/program.ts';

test('keeps the canonical program protocol-neutral', () => {
  const source = readFileSync(
    new URL('../../../../harness/core/input/program.ts', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(source, /crystal-(?:keyboard|mouse|wheel)/);
  assert.doesNotMatch(source, /\\uE0[0-9A-F]{2}/i);
  assert.doesNotMatch(source, /button:\s*(?:0|1|2)\b/);
  assert.doesNotMatch(source, /requiredCapabilities\s*:/);
});

test('creates ordinary readonly-by-type programs with durations on ticks', () => {
  const program = createInputProgram('pointer-move', [
    inputTick([pointerMove(viewportPoint(10, 20))], 120),
  ]);

  assert.deepEqual(program, {
    id: 'pointer-move',
    ticks: [
      {
        actions: [
          {
            device: 'pointer',
            type: 'pointerMove',
            coordinateSpace: 'viewport',
            x: 10,
            y: 20,
          },
        ],
        durationMs: 120,
      },
    ],
  });
  assert.equal(Object.isFrozen(program), false);
  assert.equal(Object.isFrozen(program.ticks), false);
  assert.equal(Object.isFrozen(program.ticks[0]), false);
});

test('represents a pause as an actionless positive-duration tick', () => {
  assert.deepEqual(waitTick(37), { actions: [], durationMs: 37 });
  assert.throws(
    () =>
      createInputProgram('actionless-immediate', [
        { actions: [], durationMs: 0 },
        inputTick([pointerMove(viewportPoint(1, 2))]),
      ]),
    /actionless tick.*positive duration/i,
  );
});

test('requires a non-whitespace id and at least one device action', () => {
  const move = inputTick([pointerMove(viewportPoint(1, 2))]);
  assert.throws(() => createInputProgram('', [move]), /id/i);
  assert.throws(() => createInputProgram('   ', [move]), /id/i);
  assert.throws(() => createInputProgram('empty', []), /at least one tick/i);
  assert.throws(
    () => createInputProgram('wait-only', [waitTick(1)]),
    /at least one device action/i,
  );
});

test('validates viewport coordinates and tick durations as safe integers', () => {
  for (const [label, value] of [
    ['negative', -1],
    ['fractional', 1.5],
    ['infinite', Number.POSITIVE_INFINITY],
    ['nan', Number.NaN],
    ['unsafe', Number.MAX_SAFE_INTEGER + 1],
  ] as const) {
    assert.throws(
      () =>
        createInputProgram(label, [
          inputTick([pointerMove(viewportPoint(value, 2))]),
        ]),
      /viewport coordinates.*non-negative safe integers/i,
      label,
    );
    assert.throws(
      () =>
        createInputProgram(label, [
          inputTick([pointerMove(viewportPoint(1, 2))], value),
        ]),
      /duration.*non-negative safe integer/i,
      label,
    );
  }

  assert.doesNotThrow(() =>
    createInputProgram('immediate', [
      inputTick([pointerMove(viewportPoint(0, Number.MAX_SAFE_INTEGER))]),
    ]),
  );
});

test('allows at most one action per device in a tick', () => {
  assert.throws(
    () =>
      createInputProgram('duplicate-key-device', [
        inputTick([keyDown('Shift'), keyUp('Shift')]),
      ]),
    /two actions.*key device/i,
  );
  assert.throws(
    () =>
      createInputProgram('duplicate-pointer-device', [
        inputTick([pointerDown('left'), pointerUp('left')]),
      ]),
    /two actions.*pointer device/i,
  );
  assert.throws(
    () =>
      createInputProgram('duplicate-wheel-device', [
        inputTick([
          wheelScroll(viewportPoint(1, 2), 1, 0),
          wheelScroll(viewportPoint(1, 2), 0, 1),
        ]),
      ]),
    /two actions.*wheel device/i,
  );
});

test('validates wheel deltas as non-zero signed safe integers', () => {
  assert.throws(
    () =>
      createInputProgram('zero-wheel', [
        inputTick([wheelScroll(viewportPoint(1, 2), 0, 0)]),
      ]),
    /cannot both be zero/i,
  );

  for (const delta of [
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(
      () =>
        createInputProgram('invalid-wheel', [
          inputTick([wheelScroll(viewportPoint(1, 2), delta, 0)]),
        ]),
      /wheel deltas.*signed safe integers/i,
    );
  }

  assert.doesNotThrow(() =>
    createInputProgram('signed-wheel', [
      inputTick([
        wheelScroll(
          viewportPoint(1, 2),
          Number.MIN_SAFE_INTEGER,
          Number.MAX_SAFE_INTEGER,
        ),
      ]),
    ]),
  );
});

test('validates key and pointer-button held state through program end', () => {
  assert.throws(
    () =>
      createInputProgram('duplicate-key-down', [
        inputTick([keyDown('Shift')]),
        inputTick([keyDown('Shift')]),
        inputTick([keyUp('Shift')]),
      ]),
    /already down.*Shift/i,
  );
  assert.throws(
    () => createInputProgram('unmatched-key-up', [inputTick([keyUp('A')])]),
    /not down.*A/i,
  );
  assert.throws(
    () => createInputProgram('held-key', [inputTick([keyDown('A')])]),
    /still down.*A/i,
  );
  assert.throws(
    () =>
      createInputProgram('duplicate-button-down', [
        inputTick([pointerDown('left')]),
        inputTick([pointerDown('left')]),
        inputTick([pointerUp('left')]),
      ]),
    /already down.*left/i,
  );
  assert.throws(
    () =>
      createInputProgram('unmatched-button-up', [
        inputTick([pointerUp('right')]),
      ]),
    /not down.*right/i,
  );
  assert.throws(
    () =>
      createInputProgram('held-button', [inputTick([pointerDown('middle')])]),
    /still down.*middle/i,
  );
});

test('keeps typed characters and physical keys as distinct semantic kinds', () => {
  const physical = keyDown('A');
  const typed = typedCharacterDown('A');
  assert.equal(physical.kind, 'physicalKey');
  assert.equal(typed.kind, 'typedCharacter');
  assert.ok('key' in physical);
  assert.ok('character' in typed);

  assert.doesNotThrow(() =>
    createInputProgram('distinct-key-kinds', [
      inputTick([physical]),
      inputTick([typed]),
      inputTick([typedCharacterUp('A')]),
      inputTick([keyUp('A')]),
    ]),
  );
  assert.throws(
    () =>
      createInputProgram('cross-kind-release', [
        inputTick([keyDown('A')]),
        inputTick([typedCharacterUp('A')]),
      ]),
    /not down.*A|different key kind/i,
  );
});

test('derives capabilities in stable order without storing them', () => {
  const program = createInputProgram('all-devices', [
    inputTick([
      keyDown('A'),
      pointerMove(viewportPoint(8, 13)),
      wheelScroll(viewportPoint(21, 34), 5, -8),
    ]),
    inputTick([keyUp('A')]),
  ]);

  assert.deepEqual(requiredCapabilities(program), [
    'pointer',
    'keyboard',
    'scrollWheel',
  ]);
  assert.equal('requiredCapabilities' in program, false);
  assert.deepEqual(
    requiredCapabilities(
      createInputProgram('keyboard', [
        inputTick([typedCharacterDown('x')]),
        inputTick([typedCharacterUp('x')]),
      ]),
    ),
    ['keyboard'],
  );
});

test('the InputAction union does not admit pauses or protocol fields', () => {
  const actions: readonly InputAction[] = [
    pointerMove(viewportPoint(1, 2)),
    pointerDown('left'),
    pointerUp('left'),
    keyDown('Shift'),
    keyUp('Shift'),
    typedCharacterDown('x'),
    typedCharacterUp('x'),
    wheelScroll(viewportPoint(1, 2), 0, -1),
  ];

  assert.equal(
    actions.some((action) => String(action.device) === 'pause'),
    false,
  );
  assert.equal(
    actions.some((action) => 'duration' in action),
    false,
  );
  assert.equal(
    actions.some((action) => 'origin' in action),
    false,
  );
  assert.equal(
    actions.some((action) => 'value' in action),
    false,
  );
});

test('rejects forged runtime action discriminants with clear invalid-action errors', () => {
  const forgedAction = (value: unknown): InputAction => value as InputAction;
  const invalidActions = [
    ['device', forgedAction({ device: 'touch', type: 'tap', x: 1, y: 2 })],
    [
      'key type',
      forgedAction({
        device: 'key',
        kind: 'physicalKey',
        type: 'press',
        key: 'A',
      }),
    ],
    [
      'key kind',
      forgedAction({
        device: 'key',
        kind: 'virtualKey',
        type: 'keyDown',
        key: 'A',
      }),
    ],
    [
      'physical key field',
      forgedAction({
        device: 'key',
        kind: 'physicalKey',
        type: 'keyDown',
      }),
    ],
    [
      'typed character field',
      forgedAction({
        device: 'key',
        kind: 'typedCharacter',
        type: 'keyDown',
      }),
    ],
    [
      'pointer type',
      forgedAction({
        device: 'pointer',
        type: 'teleport',
        coordinateSpace: 'viewport',
        x: 1,
        y: 2,
      }),
    ],
    [
      'pointer move fields',
      forgedAction({
        device: 'pointer',
        type: 'pointerMove',
        coordinateSpace: 'viewport',
        x: 1,
      }),
    ],
    [
      'pointer button field',
      forgedAction({
        device: 'pointer',
        type: 'pointerDown',
      }),
    ],
    [
      'wheel type',
      forgedAction({
        device: 'wheel',
        type: 'spin',
        coordinateSpace: 'viewport',
        x: 1,
        y: 2,
        deltaX: 0,
        deltaY: 1,
      }),
    ],
    [
      'wheel fields',
      forgedAction({
        device: 'wheel',
        type: 'scroll',
        coordinateSpace: 'viewport',
        x: 1,
        y: 2,
        deltaX: 0,
      }),
    ],
  ] as const;

  for (const [label, action] of invalidActions) {
    assert.throws(
      () => createInputProgram(label, [inputTick([action])]),
      /invalid input action/i,
      label,
    );
  }
});
