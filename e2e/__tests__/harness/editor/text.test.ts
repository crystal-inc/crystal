import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createTextEditor } from "../../../harness/editor/text.ts";
import type { Keyboard } from "../../../harness/core/input/keyboard.ts";
import { WEB_CHROMIUM_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import { WEB_TARGET } from "../../../harness/core/runtime/target.ts";

function recordingKeyboard(): {
  readonly keyboard: Keyboard;
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    keyboard: {
      async press(chord) {
        calls.push(`press:${chord}`);
      },
      async type(text) {
        calls.push(`type:${text}`);
      },
    },
  };
}

test("active text access waits for the real editor before typing", async () => {
  let lookup = 0;
  const selectors: string[] = [];
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        selectors.push(selector);
        lookup += 1;
        return lookup === 1 ? [] : [{ elementId: "text-editor" }];
      },
      async waitUntil(condition: () => Promise<boolean>) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          if (await condition()) return true;
        }
        throw new Error("fake timeout");
      },
    },
    false,
  );
  const { calls, keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    keyboard,
  );

  await text.waitForActive();
  await text.type("Hello");

  assert.deepEqual(calls, ["type:Hello"]);
  assert.deepEqual(selectors, [
    "aria/Text editor",
    "aria/Text editor",
    "aria/Text editor",
  ]);
});

test("text typing rejects an empty payload before touching the driver", async () => {
  _setGlobal(
    "browser",
    {
      async $$() {
        throw new Error("driver must not be touched");
      },
    },
    false,
  );
  const { keyboard } = recordingKeyboard();
  const text = createTextEditor(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    keyboard,
  );

  await assert.rejects(text.type(""), /non-empty/i);
});
