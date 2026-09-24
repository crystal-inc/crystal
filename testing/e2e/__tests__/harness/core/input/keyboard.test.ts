import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createKeyboard } from '../../../../harness/core/input/keyboard.ts';
import type { InputProgram } from '../../../../harness/core/input/program.ts';

function recordingKeyboard(): {
  readonly keyboard: ReturnType<typeof createKeyboard>;
  readonly programs: InputProgram[];
} {
  const programs: InputProgram[] = [];
  return {
    keyboard: createKeyboard(async (program: InputProgram) => {
      programs.push(program);
    }),
    programs,
  };
}

test('keyboard delegates chord parsing to the pure physical-key compiler', async () => {
  const source = readFileSync(
    new URL('../../../../harness/core/input/keyboard.ts', import.meta.url),
    'utf8',
  );

  assert.match(source, /\bencodeKey\b|\bkeyDown\b/);
  assert.doesNotMatch(source, /from ["']webdriverio["']/);
  assert.doesNotMatch(source, /\bNAMED_KEYS\b/);

  const { keyboard, programs } = recordingKeyboard();
  await keyboard.press('Meta+Shift+Z');

  assert.equal(programs.length, 1);
  assert.deepEqual(programs[0], {
    id: 'keyboard-chord',
    ticks: [
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'Meta',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'Shift',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'Z',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'Z',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'Shift',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'Meta',
          },
        ],
        durationMs: 0,
      },
    ],
  });
});

test('keyboard type preserves Unicode code points and executes one whole program', async () => {
  const { keyboard, programs } = recordingKeyboard();

  await keyboard.type('Hi /tmp/😀');

  assert.equal(programs.length, 1);
  const characters = [...'Hi /tmp/😀'];
  assert.deepEqual(programs[0], {
    id: 'keyboard-type',
    ticks: characters.flatMap((character) => [
      {
        actions: [
          {
            device: 'key',
            kind: 'typedCharacter',
            type: 'keyDown',
            character,
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'typedCharacter',
            type: 'keyUp',
            character,
          },
        ],
        durationMs: 0,
      },
    ]),
  });
});

test('keyboard type can pace controlled-input characters without splitting the program', async () => {
  const { keyboard, programs } = recordingKeyboard();

  await keyboard.type('250', { intervalMs: 24 });

  assert.equal(programs.length, 1);
  assert.deepEqual(
    programs[0]?.ticks.map((tick) => tick.durationMs),
    [0, 0, 24, 0, 0, 24, 0, 0],
  );
});

test('keyboard sequence keeps chords in one program with an exact interval', async () => {
  const { keyboard, programs } = recordingKeyboard();

  await keyboard.pressSequence(
    ['Meta+a', 'ArrowLeft', 'ArrowRight', 'ArrowRight'],
    { intervalMs: 24 },
  );

  assert.equal(programs.length, 1);
  assert.deepEqual(programs[0], {
    id: 'keyboard-sequence',
    ticks: [
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'Meta',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'a',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'a',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'Meta',
          },
        ],
        durationMs: 0,
      },
      { actions: [], durationMs: 24 },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'ArrowLeft',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'ArrowLeft',
          },
        ],
        durationMs: 0,
      },
      { actions: [], durationMs: 24 },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'ArrowRight',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'ArrowRight',
          },
        ],
        durationMs: 0,
      },
      { actions: [], durationMs: 24 },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyDown',
            key: 'ArrowRight',
          },
        ],
        durationMs: 0,
      },
      {
        actions: [
          {
            device: 'key',
            kind: 'physicalKey',
            type: 'keyUp',
            key: 'ArrowRight',
          },
        ],
        durationMs: 0,
      },
    ],
  });
});

test('keyboard leaves W3C-specific typed-character validation to the transport encoder', async () => {
  const { keyboard, programs } = recordingKeyboard();

  await assert.rejects(keyboard.type(''), /non-empty text/i);
  await keyboard.type('\uE00D');
  assert.equal(programs.length, 1);
  assert.equal(
    programs[0]?.ticks[0]?.actions[0]?.device === 'key'
      ? programs[0].ticks[0]?.actions[0]?.kind
      : undefined,
    'typedCharacter',
  );
});

test('keyboard rejects malformed chords but keeps non-W3C physical keys canonical', async () => {
  const { keyboard, programs } = recordingKeyboard();

  await assert.rejects(keyboard.press('Meta++Z'), /empty key/i);
  await keyboard.press('Hyper+Z');
  assert.equal(programs.length, 1);
  assert.equal(
    programs[0]?.ticks[0]?.actions[0]?.device === 'key' &&
      programs[0].ticks[0]?.actions[0]?.kind === 'physicalKey'
      ? programs[0].ticks[0]?.actions[0].key
      : undefined,
    'Hyper',
  );
});
