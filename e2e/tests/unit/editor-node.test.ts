import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createEditorNode } from "../../harness/editor/node.js";
import { WEB_TARGET } from "../../harness/core/target.js";

const unusedInput = {
  async clickControl() {},
  async clickBounds() {},
  async doubleClick() {},
  async rightClick() {},
  async longPress() {},
  async dragBoundsBy() {},
  async wheel() {},
  async pinch() {},
};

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
    createEditorNode(WEB_TARGET, unusedInput, "Duplicate"),
    /Expected one accessible name "Duplicate", found 2/,
  );
});
