import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";
import { Key } from "webdriverio";

import { createInput } from "../../harness/core/input.js";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/target.js";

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

test("web keyboard uses BiDi key actions and never classic browser.action", async () => {
  const classicCalls: string[] = [];
  const performCalls: unknown[] = [];
  const releaseCalls: unknown[] = [];
  _setGlobal(
    "browser",
    {
      isBidi: true,
      action() {
        classicCalls.push("action");
        throw new Error("classic action must not be used on web");
      },
      async browsingContextGetTree() {
        return { contexts: [{ context: "keyboard-context" }] };
      },
      async inputPerformActions(parameters: unknown) {
        performCalls.push(parameters);
      },
      async inputReleaseActions(parameters: unknown) {
        releaseCalls.push(parameters);
      },
    },
    false,
  );

  await createInput(WEB_TARGET).keyboard.press("Meta+Z");

  assert.deepEqual(performCalls, [
    {
      context: "keyboard-context",
      actions: [
        {
          type: "key",
          id: "glaze-keyboard",
          actions: [
            { type: "keyDown", value: Key.Command },
            { type: "keyDown", value: "z" },
            { type: "keyUp", value: "z" },
            { type: "keyUp", value: Key.Command },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(releaseCalls, [{ context: "keyboard-context" }]);
  assert.deepEqual(classicCalls, []);
});

test("native keyboard uses one classic W3C key source and never BiDi", async () => {
  const action = new RecordingKeyAction();
  const bidiCalls: string[] = [];
  _setGlobal(
    "browser",
    {
      action(type: string) {
        assert.equal(type, "key");
        return action;
      },
      async inputPerformActions() {
        bidiCalls.push("perform");
      },
      async inputReleaseActions() {
        bidiCalls.push("release");
      },
    },
    false,
  );

  await createInput(MACOS_TARGET).keyboard.press("Meta+Z");

  assert.deepEqual(action.steps, [
    { kind: "down", value: Key.Command },
    { kind: "down", value: "z" },
    { kind: "up", value: "z" },
    { kind: "up", value: Key.Command },
    { kind: "perform" },
  ]);
  assert.deepEqual(bidiCalls, []);
});

test("keyboard rejects malformed chords before creating any input source", async () => {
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
  const keyboard = createInput(MACOS_TARGET).keyboard;

  await assert.rejects(keyboard.press("Meta++Z"), /empty key/i);
  await assert.rejects(keyboard.press("Hyper+Z"), /unsupported key/i);
  assert.equal(actionCalls, 0);
});

test("web keyboard resolves named keys like Space through the BiDi key source", async () => {
  const performCalls: unknown[] = [];
  _setGlobal(
    "browser",
    {
      isBidi: true,
      async browsingContextGetTree() {
        return { contexts: [{ context: "keyboard-context" }] };
      },
      async inputPerformActions(parameters: unknown) {
        performCalls.push(parameters);
      },
      async inputReleaseActions() {},
    },
    false,
  );

  await createInput(WEB_TARGET).keyboard.press("Space");

  assert.deepEqual(performCalls, [
    {
      context: "keyboard-context",
      actions: [
        {
          type: "key",
          id: "glaze-keyboard",
          actions: [
            { type: "keyDown", value: Key.Space },
            { type: "keyUp", value: Key.Space },
          ],
        },
      ],
    },
  ]);
});

test("web keyboard types each character as its own keyDown/keyUp pair in order", async () => {
  const performCalls: unknown[] = [];
  _setGlobal(
    "browser",
    {
      isBidi: true,
      async browsingContextGetTree() {
        return { contexts: [{ context: "keyboard-context" }] };
      },
      async inputPerformActions(parameters: unknown) {
        performCalls.push(parameters);
      },
      async inputReleaseActions() {},
    },
    false,
  );

  await createInput(WEB_TARGET).keyboard.type("Hi");

  assert.deepEqual(performCalls, [
    {
      context: "keyboard-context",
      actions: [
        {
          type: "key",
          id: "glaze-keyboard",
          actions: [
            { type: "keyDown", value: "H" },
            { type: "keyUp", value: "H" },
            { type: "keyDown", value: "i" },
            { type: "keyUp", value: "i" },
          ],
        },
      ],
    },
  ]);
});

test("native keyboard types via one classic key source and never BiDi", async () => {
  const action = new RecordingKeyAction();
  const bidiCalls: string[] = [];
  _setGlobal(
    "browser",
    {
      action(type: string) {
        assert.equal(type, "key");
        return action;
      },
      async inputPerformActions() {
        bidiCalls.push("perform");
      },
    },
    false,
  );

  await createInput(MACOS_TARGET).keyboard.type("ab");

  assert.deepEqual(action.steps, [
    { kind: "down", value: "a" },
    { kind: "up", value: "a" },
    { kind: "down", value: "b" },
    { kind: "up", value: "b" },
    { kind: "perform" },
  ]);
  assert.deepEqual(bidiCalls, []);
});

test("keyboard type rejects empty text before creating any input source", async () => {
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

  await assert.rejects(
    createInput(MACOS_TARGET).keyboard.type(""),
    /non-empty text/i,
  );
  assert.equal(actionCalls, 0);
});
