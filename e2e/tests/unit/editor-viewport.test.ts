import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import type { Rect } from "../../harness/core/input.js";
import { WEB_TARGET } from "../../harness/core/target.js";
import { createEditorCanvas } from "../../harness/editor/canvas.js";
import { createCanvasViewport } from "../../harness/editor/viewport.js";
import {
  exercisePointerTarget,
  expectedPointerTargetCalls,
  POINTER_TARGET_ACTION_COUNT,
  recordingPointerInput,
} from "./_fakeInput.js";
import { testExecution } from "./executionTestUtils.js";

const CANVAS_BOUNDS: Rect = { x: 0, y: 0, width: 1000, height: 800 };

function installBrowser(): void {
  _setGlobal(
    "browser",
    {
      async getElementRect(elementId: string) {
        assert.equal(elementId, "canvas-root");
        return CANVAS_BOUNDS;
      },
    },
    false,
  );
}

test("viewport bounds and canvas-relative point derive from the AX-detected root", async () => {
  installBrowser();
  const viewport = createCanvasViewport(
    async () =>
      ({
        elementId: "canvas-root",
      }) as WebdriverIO.Element,
  );

  assert.deepEqual(await viewport.bounds(), CANVAS_BOUNDS);
  assert.deepEqual(await viewport.point(), {
    coordinateSpace: "viewport",
    x: 500,
    y: 400,
  });
  assert.deepEqual(await viewport.point({ x: 0.25, y: 0.75 }), {
    coordinateSpace: "viewport",
    x: 250,
    y: 600,
  });
});

test("canvas re-resolves bounds once for every shared physical action", async () => {
  let rootResolutions = 0;
  const expectedBounds = Array.from(
    { length: POINTER_TARGET_ACTION_COUNT },
    (_, index) => ({
      x: index * 10,
      y: index * 20,
      width: 1000,
      height: 800,
    }),
  );
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        assert.equal(selector, "aria/Canvas");
        return [{ elementId: `canvas-${rootResolutions++}` }];
      },
      async getElementRect(elementId: string) {
        const index = Number(elementId.replace("canvas-", ""));
        return expectedBounds[index];
      },
    },
    false,
  );
  const { calls, input } = recordingPointerInput();
  const canvas = createEditorCanvas(
    WEB_TARGET,
    input,
    testExecution(WEB_TARGET),
  );

  await exercisePointerTarget(canvas);

  assert.equal(rootResolutions, POINTER_TARGET_ACTION_COUNT);
  assert.deepEqual(calls, expectedPointerTargetCalls(expectedBounds));
});
