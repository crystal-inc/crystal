import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createEditorNode } from "../../../harness/editor/node.ts";
import { WEB_TARGET } from "../../../harness/core/runtime/target.ts";
import { WEB_CHROMIUM_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import {
  exercisePointerTarget,
  expectedPointerTargetCalls,
  noopPointerInput,
  POINTER_TARGET_ACTION_COUNT,
  recordingPointerInput,
} from "../core/input/_fakeInput.ts";

const unusedInput = noopPointerInput();

test("editor node is validated once but re-queries its scoped AX element for every observation", async () => {
  let generation = 1;
  const nodeElements = {
    1: { elementId: "node-1" },
    2: { elementId: "node-2" },
  } as const;
  const canvasRoot = {
    async $$(selector: string) {
      assert.equal(selector, "aria/Movable rectangle");
      return [nodeElements[generation as 1 | 2]];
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
        return elementId === "node-1"
          ? { x: 10, y: 20, width: 30, height: 40 }
          : { x: 110, y: 120, width: 30, height: 40 };
      },
    },
    false,
  );

  const node = await createEditorNode(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    unusedInput,
    "Movable rectangle",
  );
  generation = 2;

  assert.deepEqual(await node.bounds(), {
    x: 110,
    y: 120,
    width: 30,
    height: 40,
  });
});

test("editor node rejects an ambiguous name inside Canvas", async () => {
  const canvasRoot = {
    async $$() {
      return [Symbol("first"), Symbol("second")];
    },
  };
  _setGlobal(
    "browser",
    {
      async $$() {
        return [canvasRoot];
      },
    },
    false,
  );

  await assert.rejects(
    createEditorNode(
      WEB_TARGET,
      WEB_CHROMIUM_PROFILE,
      unusedInput,
      "Duplicate",
    ),
    /Expected one accessible name "Duplicate", found 2/,
  );
});

test("an editor node re-resolves bounds once for every shared physical action", async () => {
  let namedResolutions = 0;
  const expectedBounds = Array.from(
    { length: POINTER_TARGET_ACTION_COUNT },
    (_, index) => ({
      x: 100 + index * 10,
      y: 200 + index * 10,
      width: 30,
      height: 40,
    }),
  );
  const canvasRoot = {
    async $$(selector: string) {
      assert.equal(selector, "aria/Movable rectangle");
      const resolution = namedResolutions++;
      return [{ elementId: `node-${resolution}` }];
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
        const index = Number(elementId.replace("node-", "")) - 1;
        return expectedBounds[index];
      },
    },
    false,
  );
  const { calls, input } = recordingPointerInput();

  const node = await createEditorNode(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    input,
    "Movable rectangle",
  );
  await exercisePointerTarget(node);

  assert.equal(namedResolutions, POINTER_TARGET_ACTION_COUNT + 1);
  assert.deepEqual(calls, expectedPointerTargetCalls(expectedBounds));
});
