import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";
import { Key } from "webdriverio";

import { createKeyboard } from "../../harness/core/keyboard.js";

class RecordingKeyAction {
  readonly steps: Array<{
    readonly kind: "down" | "up" | "perform";
    readonly value?: string;
  }> = [];

  down(value: string): this {
    this.steps.push({ kind: "down", value });
    return this;
  }

  up(value: string): this {
    this.steps.push({ kind: "up", value });
    return this;
  }

  async perform(): Promise<void> {
    this.steps.push({ kind: "perform" });
  }
}

test("keyboard press uses one W3C key source and releases a chord in reverse order", async () => {
  const action = new RecordingKeyAction();
  _setGlobal(
    "browser",
    {
      action(type: string) {
        assert.equal(type, "key");
        return action;
      },
    },
    false,
  );

  await createKeyboard().press("Meta+Z");

  assert.deepEqual(action.steps, [
    { kind: "down", value: Key.Command },
    { kind: "down", value: "z" },
    { kind: "up", value: "z" },
    { kind: "up", value: Key.Command },
    { kind: "perform" },
  ]);
});

test("keyboard press rejects malformed and unsupported chords before creating input", async () => {
  let actionCalls = 0;
  _setGlobal(
    "browser",
    {
      action() {
        actionCalls += 1;
        return new RecordingKeyAction();
      },
    },
    false,
  );

  await assert.rejects(createKeyboard().press("Meta++Z"), /empty key/i);
  await assert.rejects(createKeyboard().press("Hyper+Z"), /unsupported key/i);
  assert.equal(actionCalls, 0);
});
