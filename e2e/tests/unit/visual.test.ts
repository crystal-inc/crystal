import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { matchCanvasVisual } from "../../harness/editor/visual.js";

const root = { elementId: "canvas-root" } as WebdriverIO.Element;

function installVisualBrowser(result: unknown): {
  readonly calls: unknown[];
} {
  const calls: unknown[] = [];
  _setGlobal(
    "browser",
    {
      async checkElement(...parameters: unknown[]) {
        calls.push(parameters);
        return result;
      },
    },
    false,
  );
  return { calls };
}

test("canvas visual uses the public element comparison with renderer baseline tag", async () => {
  const recording = installVisualBrowser(0.5);

  await matchCanvasVisual(root, "rectangle-moved");

  assert.deepEqual(recording.calls, [
    [root, "rectangle-moved", { ignoreAntialiasing: true }],
  ]);
});

test("canvas visual rejects excessive and non-single-browser comparison results", async () => {
  installVisualBrowser(0.51);
  await assert.rejects(
    matchCanvasVisual(root, "rectangle-moved"),
    /differs by 0\.51%.*maximum is 0\.5%/,
  );

  installVisualBrowser({ chrome: 0 });
  await assert.rejects(
    matchCanvasVisual(root, "rectangle-moved"),
    /single-browser numeric mismatch/,
  );
});
