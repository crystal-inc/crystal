import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  createViewportAdapter,
  initializeApplicationViewport,
} from "../../../harness/core/viewport.ts";
import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../harness/core/runtime/target.ts";

test("web viewport adapter resizes and restores the application viewport while preserving DPR", async () => {
  let application = {
    innerWidth: 1180,
    innerHeight: 760,
    devicePixelRatio: 2,
  };
  const requestedViewports: Array<{
    width: number;
    height: number;
    devicePixelRatio?: number;
  }> = [];

  _setGlobal(
    "browser",
    {
      async getWindowRect() {
        return { x: 12, y: 34, width: 1200, height: 800 };
      },
      async setViewport(viewport: {
        width: number;
        height: number;
        devicePixelRatio?: number;
      }) {
        requestedViewports.push(viewport);
        application = {
          innerWidth: viewport.width,
          innerHeight: viewport.height,
          devicePixelRatio:
            viewport.devicePixelRatio ?? application.devicePixelRatio,
        };
      },
      async execute() {
        return JSON.stringify(application);
      },
    },
    false,
  );

  const viewport = createViewportAdapter(WEB_TARGET);
  assert.deepEqual(await viewport.size(), {
    innerWidth: 1180,
    innerHeight: 760,
    devicePixelRatio: 2,
  });
  const observed = await viewport.withSize(
    { width: 1600, height: 400 },
    async (size) => size,
  );

  assert.deepEqual(observed, {
    innerWidth: 1600,
    innerHeight: 400,
    devicePixelRatio: 2,
  });
  assert.deepEqual(requestedViewports, [
    { width: 1600, height: 400, devicePixelRatio: 2 },
    { width: 1180, height: 760, devicePixelRatio: 2 },
  ]);
});

test("viewport adapter reports both callback and restoration failures", async () => {
  let application = {
    innerWidth: 1180,
    innerHeight: 760,
    devicePixelRatio: 2,
  };

  _setGlobal(
    "browser",
    {
      async getWindowRect() {
        return { x: 12, y: 34, width: 1200, height: 800 };
      },
      async setViewport(viewport: {
        width: number;
        height: number;
        devicePixelRatio?: number;
      }) {
        application =
          viewport.width === 1180 && viewport.height === 760
            ? {
                innerWidth: 1179,
                innerHeight: 760,
                devicePixelRatio: viewport.devicePixelRatio ?? 2,
              }
            : {
                innerWidth: viewport.width,
                innerHeight: viewport.height,
                devicePixelRatio: viewport.devicePixelRatio ?? 2,
              };
      },
      async execute() {
        return JSON.stringify(application);
      },
    },
    false,
  );

  const viewport = createViewportAdapter(WEB_TARGET);
  await assert.rejects(
    viewport.withSize({ width: 1600, height: 400 }, async () => {
      throw new Error("scenario callback failed");
    }),
    (error: unknown) => {
      assert.ok(error instanceof AggregateError);
      assert.match(error.message, /scenario callback failed/);
      assert.match(error.message, /Viewport restore did not recover/);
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
          devicePixelRatio: 2,
        });
      },
    },
    false,
  );

  const viewport = createViewportAdapter(MACOS_TARGET);
  const observed = await viewport.withSize(
    { width: 1600, height: 400 },
    async (size) => size,
  );

  assert.deepEqual(observed, {
    innerWidth: 1600,
    innerHeight: 400,
    devicePixelRatio: 2,
  });
  assert.deepEqual(requestedRects, [
    { x: 20, y: 40, width: 3200, height: 864 },
    { x: 20, y: 40, width: 2400, height: 1600 },
  ]);
});

test("viewport adapter rejects invalid application DPR", async () => {
  _setGlobal(
    "browser",
    {
      async execute() {
        return JSON.stringify({
          innerWidth: 1180,
          innerHeight: 760,
          devicePixelRatio: 0,
        });
      },
    },
    false,
  );

  await assert.rejects(
    createViewportAdapter(WEB_TARGET).size(),
    /invalid application inner dimensions/,
  );
});

test("web viewport adapter rejects an application viewport not honored by WebDriver", async () => {
  const application = {
    innerWidth: 1180,
    innerHeight: 760,
    devicePixelRatio: 2,
  };

  _setGlobal(
    "browser",
    {
      async setViewport() {},
      async execute() {
        return JSON.stringify(application);
      },
    },
    false,
  );

  await assert.rejects(
    createViewportAdapter(WEB_TARGET).resize({
      width: 1600,
      height: 400,
    }),
    /could not honor requested application viewport 1600x400 at DPR 2/,
  );
});

test("web viewport initialization pins the current logical viewport and DPR", async () => {
  const application = {
    innerWidth: 1180,
    innerHeight: 760,
    devicePixelRatio: 2,
  };
  const requestedViewports: Array<{
    width: number;
    height: number;
    devicePixelRatio?: number;
  }> = [];

  _setGlobal(
    "browser",
    {
      async setViewport(viewport: {
        width: number;
        height: number;
        devicePixelRatio?: number;
      }) {
        requestedViewports.push(viewport);
      },
      async execute() {
        return JSON.stringify(application);
      },
    },
    false,
  );

  assert.deepEqual(await initializeApplicationViewport(WEB_TARGET), application);
  assert.deepEqual(requestedViewports, [
    {
      width: 1180,
      height: 760,
      devicePixelRatio: 2,
    },
  ]);
});
