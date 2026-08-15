import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";
import { encode } from "fast-png";

import { WEB_CHROMIUM_PROFILE } from "../../../harness/core/runtime/automationProfile.ts";
import { WEB_TARGET } from "../../../harness/core/runtime/target.ts";
import {
  createEditorCanvas,
  parseCanvasVisibleRect,
  resolveCanvasRoot,
} from "../../../harness/editor/canvas.ts";
import { decodeRgbaImage } from "../../../harness/editor/visual/pngComparison.ts";
import { recordingPointerInput } from "../core/input/_fakeInput.ts";
import { testExecution } from "../../support/executionTestUtils.ts";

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
        assert.equal(
          selector,
          '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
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

test("captureRectPng crops one fixed screen-space region from the canvas root", async () => {
  const width = 4;
  const height = 4;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set([x * 20, y * 30, 100, 255], (y * width + x) * 4);
    }
  }
  const screenshot = Buffer.from(
    encode({ width, height, channels: 4, depth: 8, data }),
  ).toString("base64");
  let screenshotCalls = 0;
  _setGlobal(
    "browser",
    {
      async $$(selector: string) {
        assert.equal(
          selector,
          '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
        );
        return [{ elementId: "canvas-root" }];
      },
      async getElementRect(elementId: string) {
        assert.equal(elementId, "canvas-root");
        return { x: 10, y: 20, width: 4, height: 4 };
      },
      async takeElementScreenshot(elementId: string) {
        assert.equal(elementId, "canvas-root");
        screenshotCalls += 1;
        return screenshot;
      },
      async waitUntil(condition: () => Promise<boolean>) {
        assert.equal(await condition(), true);
        return true;
      },
    },
    false,
  );
  const canvas = createEditorCanvas(
    WEB_TARGET,
    WEB_CHROMIUM_PROFILE,
    recordingPointerInput().input,
    testExecution(WEB_TARGET),
  );

  const cropped = decodeRgbaImage(
    await canvas.captureRectPng({ x: 11, y: 21, width: 2, height: 2 }),
    "cropped capture",
  );

  assert.equal(screenshotCalls, 1);
  assert.equal(cropped.width, 2);
  assert.equal(cropped.height, 2);
  assert.deepEqual([...cropped.data.slice(0, 4)], [20, 30, 100, 255]);
});
