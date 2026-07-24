import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createKeyboard } from "../../../../harness/core/input/keyboard.ts";
import type { InputSequence } from "../../../../harness/core/input/sequence.ts";

const W3C_KEY = Object.freeze({
  Meta: "\uE03D",
  Shift: "\uE008",
  Space: "\uE00D",
});

function recordingKeyboard(): {
  readonly keyboard: ReturnType<typeof createKeyboard>;
  readonly sequences: InputSequence[];
} {
  const sequences: InputSequence[] = [];
  return {
    keyboard: createKeyboard(async (sequence: InputSequence) => {
      sequences.push(sequence);
    }),
    sequences,
  };
}

test("keyboard delegates chord parsing to the pure physical-key compiler", async () => {
  const source = readFileSync(
    new URL("../../../../harness/core/input/keyboard.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /\bencodeKey\b|\bkeyDown\b/);
  assert.doesNotMatch(source, /from ["']webdriverio["']/);
  assert.doesNotMatch(source, /\bNAMED_KEYS\b/);

  const { keyboard, sequences } = recordingKeyboard();
  await keyboard.press("Meta+Shift+Z");

  assert.equal(sequences.length, 1);
  assert.deepEqual(sequences[0], {
    id: "keyboard-chord",
    requiredCapabilities: ["keyboard"],
    sources: [
      {
        type: "key",
        id: "glaze-keyboard",
        actions: [
          { type: "keyDown", value: W3C_KEY.Meta },
          { type: "keyDown", value: W3C_KEY.Shift },
          { type: "keyDown", value: "z" },
          { type: "keyUp", value: "z" },
          { type: "keyUp", value: W3C_KEY.Shift },
          { type: "keyUp", value: W3C_KEY.Meta },
        ],
      },
    ],
  });
});

test("keyboard type preserves Unicode code points and executes one whole sequence", async () => {
  const { keyboard, sequences } = recordingKeyboard();

  await keyboard.type("Hi /tmp/😀");

  assert.equal(sequences.length, 1);
  const characters = [..."Hi /tmp/😀"];
  assert.deepEqual(sequences[0], {
    id: "keyboard-type",
    requiredCapabilities: ["keyboard"],
    sources: [
      {
        type: "key",
        id: "glaze-keyboard",
        actions: characters.flatMap((value) => [
          { type: "keyDown", value },
          { type: "keyUp", value },
        ]),
      },
    ],
  });
});

test("keyboard type rejects empty and WebDriver-reserved text before execution", async () => {
  const { keyboard, sequences } = recordingKeyboard();

  await assert.rejects(keyboard.type(""), /non-empty text/i);
  await assert.rejects(
    keyboard.type(`literal${W3C_KEY.Space}text`),
    /reserved WebDriver.*typed character/i,
  );
  assert.deepEqual(sequences, []);
});

test("keyboard rejects malformed chords before execution", async () => {
  const { keyboard, sequences } = recordingKeyboard();

  await assert.rejects(keyboard.press("Meta++Z"), /empty key/i);
  await assert.rejects(keyboard.press("Hyper+Z"), /unsupported key/i);
  assert.deepEqual(sequences, []);
});
