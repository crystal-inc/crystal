import { Key } from "webdriverio";

import type { InputBinding, KeyStep } from "./inputBinding.js";

export interface Keyboard {
  press(chord: string): Promise<void>;
  type(text: string): Promise<void>;
}

const KEYBOARD_ID = "glaze-keyboard";

const NAMED_KEYS: Readonly<Record<string, string>> = Object.freeze({
  Alt: Key.Alt,
  Control: Key.Control,
  Meta: Key.Command,
  Shift: Key.Shift,
  Space: Key.Space,
  Enter: Key.Enter,
  Tab: Key.Tab,
  Escape: Key.Escape,
  Backspace: Key.Backspace,
  Delete: Key.Delete,
  ArrowLeft: Key.ArrowLeft,
  ArrowRight: Key.ArrowRight,
  ArrowUp: Key.ArrowUp,
  ArrowDown: Key.ArrowDown,
});

function chordKeys(chord: string): readonly string[] {
  const tokens = chord.split("+");
  if (tokens.some((token) => token.length === 0)) {
    throw new Error(
      `Keyboard chord contains an empty key: ${JSON.stringify(chord)}`,
    );
  }

  return tokens.map((token) => {
    const named = NAMED_KEYS[token];
    if (named !== undefined) return named;
    if (/^[A-Za-z0-9]$/.test(token)) return token.toLowerCase();
    throw new Error(
      `Unsupported key ${JSON.stringify(token)} in chord ${JSON.stringify(chord)}`,
    );
  });
}

export function createKeyboard(binding: InputBinding): Keyboard {
  return Object.freeze({
    async press(chord: string): Promise<void> {
      const keys = chordKeys(chord);
      const actions = [
        ...keys.map<KeyStep>((value) => ({ type: "keyDown", value })),
        ...[...keys]
          .reverse()
          .map<KeyStep>((value) => ({ type: "keyUp", value })),
      ] satisfies readonly KeyStep[];
      await binding.perform({
        type: "key",
        id: KEYBOARD_ID,
        actions,
      });
    },
    async type(text: string): Promise<void> {
      if (text.length === 0) {
        throw new Error("Keyboard type requires non-empty text");
      }
      const actions: KeyStep[] = [];
      for (const character of text) {
        actions.push(
          { type: "keyDown", value: character },
          { type: "keyUp", value: character },
        );
      }
      await binding.perform({ type: "key", id: KEYBOARD_ID, actions });
    },
  });
}
