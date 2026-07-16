import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import type { Rect } from "../../harness/core/input.js";
import { WEB_TARGET } from "../../harness/core/target.js";
import { createEditorHandle } from "../../harness/editor/handles.js";
import { recordingPointerInput } from "./_fakeInput.js";

const HANDLE_NAME = "Movable rectangle — bottom right resize handle";
const HANDLE_BOUNDS: Rect = { x: 300, y: 260, width: 8, height: 8 };

function installBrowser(matches: readonly unknown[]): void {
  const canvasRoot = {
    async $$(selector: string) {
      assert.equal(selector, `aria/${HANDLE_NAME}`);
      return matches;
    },
  };
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        assert.equal(selector, "aria/Canvas");
        return [canvasRoot];
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, "handle-1");
        return HANDLE_BOUNDS;
      },
    },
    false,
  );
}

test("a handle targets its reported canvas-scoped bounds for click and drag", async () => {
  installBrowser([{ elementId: "handle-1" }]);
  const { calls, input } = recordingPointerInput();

  const handle = await createEditorHandle(WEB_TARGET, input, HANDLE_NAME);
  assert.deepEqual(await handle.bounds(), HANDLE_BOUNDS);

  await handle.click();
  await handle.dragBy({ x: 12, y: -4 });

  assert.deepEqual(calls, [
    { method: "clickBounds", bounds: HANDLE_BOUNDS, point: undefined },
    { method: "dragBoundsBy", bounds: HANDLE_BOUNDS, delta: { x: 12, y: -4 } },
  ]);
});

test("a handle rejects an ambiguous accessible name inside the canvas", async () => {
  installBrowser([{ elementId: "a" }, { elementId: "b" }]);
  const { input } = recordingPointerInput();

  await assert.rejects(
    createEditorHandle(WEB_TARGET, input, HANDLE_NAME),
    new RegExp(`Expected one accessible name "${HANDLE_NAME}", found 2`),
  );
});

test("a handle rejects an empty accessible name", async () => {
  const { input } = recordingPointerInput();
  await assert.rejects(
    createEditorHandle(WEB_TARGET, input, "   "),
    /Canvas control accessible name cannot be empty/,
  );
});
