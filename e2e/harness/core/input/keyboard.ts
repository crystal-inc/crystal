import type { InputProgramExecutor } from "./composer.ts";
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  typedCharacterDown,
  typedCharacterUp,
  type InputTick,
} from "./program.ts";

export interface Keyboard {
  press(chord: string): Promise<void>;
  type(text: string): Promise<void>;
}

function chordKeys(chord: string): readonly string[] {
  const tokens = chord.split("+");
  if (tokens.some((token) => token.length === 0)) {
    throw new Error(
      `Keyboard chord contains an empty key: ${JSON.stringify(chord)}`,
    );
  }
  return tokens;
}

export function createKeyboard(execute: InputProgramExecutor): Keyboard {
  return Object.freeze({
    async press(chord: string): Promise<void> {
      const keys = chordKeys(chord);
      const ticks: InputTick[] = keys.map((key) => inputTick([keyDown(key)]));
      for (const key of keys.toReversed()) {
        ticks.push(inputTick([keyUp(key)]));
      }
      await execute(createInputProgram("keyboard-chord", ticks));
    },
    async type(text: string): Promise<void> {
      if (text.length === 0) {
        throw new Error("Keyboard type requires non-empty text");
      }
      const ticks: InputTick[] = [];
      for (const character of text) {
        ticks.push(
          inputTick([typedCharacterDown(character)]),
          inputTick([typedCharacterUp(character)]),
        );
      }
      await execute(createInputProgram("keyboard-type", ticks));
    },
  });
}
