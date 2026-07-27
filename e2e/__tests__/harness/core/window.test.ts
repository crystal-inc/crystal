import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { createWindowAdapter } from "../../../harness/core/window.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../harness/core/runtime/target.ts";

test("window adapter observes application inner size through the WebDriver browsing context", async () => {
  let driverRect = { x: 12, y: 34, width: 1200, height: 800 };
  const innerOffset = { width: 20, height: 40 };
  const requestedSizes: Array<{ width: number; height: number }> = [];

  _setGlobal(
    "browser",
    {
      async getWindowRect() {
        return driverRect;
      },
      async setWindowSize(width: number, height: number) {
        requestedSizes.push({ width, height });
        driverRect = { ...driverRect, width, height };
      },
      async execute() {
        return JSON.stringify({
          innerWidth: driverRect.width - innerOffset.width,
          innerHeight: driverRect.height - innerOffset.height,
        });
      },
    },
    false,
  );

  const window = createWindowAdapter(WEB_TARGET);
  assert.deepEqual(await window.size(), {
    innerWidth: 1180,
    innerHeight: 760,
  });
  const observed = await window.withSize(
    { width: 1600, height: 400 },
    async (size) => size,
  );

  assert.deepEqual(observed, { innerWidth: 1580, innerHeight: 360 });
  assert.deepEqual(requestedSizes, [
    { width: 1600, height: 400 },
    { width: 1200, height: 800 },
  ]);
});

test("window adapter reports both callback and restoration failures", async () => {
  let driverRect = { x: 12, y: 34, width: 1200, height: 800 };
  let restoring = false;

  _setGlobal(
    "browser",
    {
      async getWindowRect() {
        return driverRect;
      },
      async setWindowSize(width: number, height: number) {
        restoring = width === 1200 && height === 800;
        driverRect = { ...driverRect, width, height };
      },
      async execute() {
        return JSON.stringify(
          restoring
            ? { innerWidth: 1000, innerHeight: 600 }
            : {
                innerWidth: driverRect.width - 20,
                innerHeight: driverRect.height - 40,
              },
        );
      },
    },
    false,
  );

  const window = createWindowAdapter(WEB_TARGET);
  await assert.rejects(
    window.withSize({ width: 1600, height: 400 }, async () => {
      throw new Error("scenario callback failed");
    }),
    (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /scenario callback failed/);
      assert.match(error.message, /Window restore did not recover/);
      assert.equal(error.errors.length, 2);
      return true;
    },
  );
});

test("macOS window adapter converts requested CSS content size to Retina driver pixels", async () => {
  let driverRect = { x: 20, y: 40, width: 2400, height: 1600 };
  const requestedRects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
  }> = [];

  _setGlobal(
    "browser",
    {
      async getWindowRect() {
        return driverRect;
      },
      async setWindowRect(
        x: number,
        y: number,
        width: number,
        height: number,
      ) {
        requestedRects.push({ x, y, width, height });
        driverRect = { x, y, width, height };
      },
      async execute() {
        return JSON.stringify({
          innerWidth: driverRect.width / 2,
          innerHeight: (driverRect.height - 64) / 2,
        });
      },
    },
    false,
  );

  const window = createWindowAdapter(MACOS_TARGET);
  const observed = await window.withSize(
    { width: 1600, height: 400 },
    async (size) => size,
  );

  assert.deepEqual(observed, { innerWidth: 1600, innerHeight: 400 });
  assert.deepEqual(requestedRects, [
    { x: 20, y: 40, width: 3200, height: 864 },
    { x: 20, y: 40, width: 2400, height: 1600 },
  ]);
});
