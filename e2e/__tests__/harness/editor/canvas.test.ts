import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { WEB_CHROMIUM_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import { WEB_TARGET } from "../../../harness/core/runtime/target.ts";
import {
  parseCanvasVisibleRect,
  resolveCanvasRoot,
} from "../../../harness/editor/canvas.ts";

test("visible canvas geometry requires a positive finite rectangle", () => {
  assert.deepEqual(
    parseCanvasVisibleRect(
      JSON.stringify({ x: 240, y: 42, width: 948, height: 752 }),
    ),
    { x: 240, y: 42, width: 948, height: 752 },
  );
  assert.throws(
    () =>
      parseCanvasVisibleRect(
        JSON.stringify({ x: 240, y: 42, width: 0, height: 752 }),
      ),
    /positive finite rectangle/,
  );
});

test("canvas root waits through a transient empty accessibility snapshot", async () => {
  const canvas = Symbol("canvas");
  let attempts = 0;

  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        assert.equal(selector, "aria/Canvas");
        attempts += 1;
        return attempts === 1 ? [] : [canvas];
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

  assert.equal(
    await resolveCanvasRoot(WEB_TARGET, WEB_CHROMIUM_PROFILE),
    canvas,
  );
  assert.equal(attempts, 2);
});
