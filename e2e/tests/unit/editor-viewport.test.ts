import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import type { Rect } from "../../harness/core/input.js";
import { createCanvasViewport } from "../../harness/editor/viewport.js";
import { recordingPointerInput } from "./_fakeInput.js";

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
  const { input } = recordingPointerInput();
  const viewport = createCanvasViewport(input, async () => ({
    elementId: "canvas-root",
  }) as WebdriverIO.Element);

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

test("pan composes a core wheel gesture over the canvas bounds", async () => {
  installBrowser();
  const { wheels, input } = recordingPointerInput();
  const viewport = createCanvasViewport(input, async () => ({
    elementId: "canvas-root",
  }) as WebdriverIO.Element);

  await viewport.pan({ x: 0, y: 240 });

  assert.deepEqual(wheels, [
    { bounds: CANVAS_BOUNDS, deltaX: 0, deltaY: 240, relative: undefined },
  ]);
});
