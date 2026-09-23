import type { InputProgramExecutor } from './composer.ts';
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  typedCharacterDown,
  typedCharacterUp,
  type InputTick,
  waitTick,
} from './program.ts';

export interface KeyboardSequenceOptions {
  readonly intervalMs: number;
}

export interface Keyboard {
  press(chord: string): Promise<void>;
  pressSequence(
    chords: readonly string[],
    options: KeyboardSequenceOptions,
  ): Promise<void>;
  type(text: string, options?: KeyboardSequenceOptions): Promise<void>;
}

function chordKeys(chord: string): readonly string[] {
  const tokens = chord.split('+');
  if (tokens.some((token) => token.length === 0)) {
    throw new Error(
      `Keyboard chord contains an empty key: ${JSON.stringify(chord)}`,
    );
  }
  return tokens;
}

function chordTicks(chord: string): InputTick[] {
  const keys = chordKeys(chord);
  const ticks: InputTick[] = keys.map((key) => inputTick([keyDown(key)]));
  for (const key of keys.toReversed()) {
    ticks.push(inputTick([keyUp(key)]));
  }
  return ticks;
}

export function createKeyboard(execute: InputProgramExecutor): Keyboard {
  return Object.freeze({
    async press(chord: string): Promise<void> {
      await execute(createInputProgram('keyboard-chord', chordTicks(chord)));
    },
    async pressSequence(
      chords: readonly string[],
      options: KeyboardSequenceOptions,
    ): Promise<void> {
      if (chords.length === 0) {
        throw new Error('Keyboard sequence requires at least one chord');
      }
      if (
        !Number.isSafeInteger(options.intervalMs) ||
        options.intervalMs <= 0
      ) {
        throw new Error(
          'Keyboard sequence interval must be a positive safe integer',
        );
      }
      const ticks = chords.flatMap((chord, index) => [
        ...chordTicks(chord),
        ...(index === chords.length - 1 ? [] : [waitTick(options.intervalMs)]),
      ]);
      await execute(createInputProgram('keyboard-sequence', ticks));
    },
    async type(text: string, options?: KeyboardSequenceOptions): Promise<void> {
      if (text.length === 0) {
        throw new Error('Keyboard type requires non-empty text');
      }
      if (
        options !== undefined &&
        (!Number.isSafeInteger(options.intervalMs) || options.intervalMs <= 0)
      ) {
        throw new Error(
          'Keyboard type interval must be a positive safe integer',
        );
      }
      const ticks: InputTick[] = [];
      const characters = [...text];
      for (const [index, character] of characters.entries()) {
        ticks.push(
          inputTick([typedCharacterDown(character)]),
          inputTick([typedCharacterUp(character)]),
          ...(options === undefined || index === characters.length - 1
            ? []
            : [waitTick(options.intervalMs)]),
        );
      }
      await execute(createInputProgram('keyboard-type', ticks));
    },
  });
}
