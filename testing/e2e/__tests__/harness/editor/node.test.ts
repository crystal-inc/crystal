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

test("web editor node resolves the canvas scene treeitem by its accessible name", async () => {
  let generation = 1;
  const nodeElements = {
    1: {
      elementId: "node-1",
      async getAttribute(name: string) {
        assert.equal(name, "aria-label");
        return "Movable rectangle";
      },
      async execute() {
        return JSON.stringify({ x: 20, y: 40, width: 60, height: 80 });
      },
    },
    2: {
      elementId: "node-2",
      async getAttribute(name: string) {
        assert.equal(name, "aria-label");
        return "Movable rectangle";
      },
      async execute() {
        return JSON.stringify({ x: 220, y: 240, width: 60, height: 80 });
      },
    },
  } as const;
  _setGlobal(
    "browser",
    {
      async waitUntil(condition: () => Promise<boolean>) {
        // The scene mirror is queried through an observable wait, so a stub of
        // the canvas has to answer one: poll until the node shows up, exactly
        // as WDIO does, and let a fatal observation break out on its own.
        while (!(await condition())) {}
        return true;
      },
      async $$(selector: string) {
        assert.equal(
          selector,
          '[role="main"][aria-label="Canvas"] [role="treeitem"]',
        );
        return [nodeElements[generation as 1 | 2]];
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
    x: 220,
    y: 240,
    width: 60,
    height: 80,
  });
});

test("editor node rejects an ambiguous name inside Canvas", async () => {
  const duplicate = {
    async getAttribute(name: string) {
      assert.equal(name, "aria-label");
      return "Duplicate";
    },
  };
  _setGlobal(
    "browser",
    {
      async waitUntil(condition: () => Promise<boolean>) {
        // The scene mirror is queried through an observable wait, so a stub of
        // the canvas has to answer one: poll until the node shows up, exactly
        // as WDIO does, and let a fatal observation break out on its own.
        while (!(await condition())) {}
        return true;
      },
      async $$(selector: string) {
        assert.equal(
          selector,
          '[role="main"][aria-label="Canvas"] [role="treeitem"]',
        );
        return [duplicate, duplicate];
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
  _setGlobal(
    "browser",
    {
      async waitUntil(condition: () => Promise<boolean>) {
        // The scene mirror is queried through an observable wait, so a stub of
        // the canvas has to answer one: poll until the node shows up, exactly
        // as WDIO does, and let a fatal observation break out on its own.
        while (!(await condition())) {}
        return true;
      },
      async $$(selector: string) {
        assert.equal(
          selector,
          '[role="main"][aria-label="Canvas"] [role="treeitem"]',
        );
        const resolution = namedResolutions++;
        return [
          {
            elementId: `node-${resolution}`,
            async getAttribute(name: string) {
              assert.equal(name, "aria-label");
              return "Movable rectangle";
            },
            async execute() {
              return JSON.stringify(expectedBounds[resolution - 1]);
            },
          },
        ];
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
