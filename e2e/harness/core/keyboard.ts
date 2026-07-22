import type { InputSequenceExecutor } from "./inputComposer.ts";
import {
  compileInputSequence,
  keyDown,
  keyUp,
  tick,
  typedCharacterDown,
  typedCharacterUp,
  type InputTick,
} from "./inputSequence.ts";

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

export function createKeyboard(execute: InputSequenceExecutor): Keyboard {
  return Object.freeze({
    async press(chord: string): Promise<void> {
      const keys = chordKeys(chord);
      const ticks: InputTick[] = keys.map((key) => tick(keyDown(key)));
      for (const key of keys.toReversed()) ticks.push(tick(keyUp(key)));
      await execute(compileInputSequence("keyboard-chord", ticks));
    },
    async type(text: string): Promise<void> {
      if (text.length === 0) {
        throw new Error("Keyboard type requires non-empty text");
      }
      const ticks: InputTick[] = [];
      for (const character of text) {
        ticks.push(
          tick(typedCharacterDown(character)),
          tick(typedCharacterUp(character)),
        );
      }
      await execute(compileInputSequence("keyboard-type", ticks));
    },
  });
}
