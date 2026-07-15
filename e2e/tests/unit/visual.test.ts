import assert from "node:assert/strict";
import { mkdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/target.js";
import {
  matchCanvasVisual,
  nativeVisualBaselinePath,
} from "../../harness/editor/visual.js";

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

  await matchCanvasVisual(WEB_TARGET, root, "rectangle-moved");

  assert.deepEqual(recording.calls, [
    [root, "rectangle-moved", { ignoreAntialiasing: true }],
  ]);
});

test("canvas visual rejects excessive and non-single-browser comparison results", async () => {
  installVisualBrowser(0.51);
  await assert.rejects(
    matchCanvasVisual(WEB_TARGET, root, "rectangle-moved"),
    /differs by 0\.51%.*maximum is 0\.5%/,
  );

  installVisualBrowser({ chrome: 0 });
  await assert.rejects(
    matchCanvasVisual(WEB_TARGET, root, "rectangle-moved"),
    /single-browser numeric mismatch/,
  );
});

const RED_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4XmP4z8DwHwAFAAH/NQZ7kgAAAABJRU5ErkJggg==",
  "base64",
);
const TWO_RED_PIXELS_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4XmP4z8DwH4QBEfcD/Z5+9BgAAAAASUVORK5CYII=",
  "base64",
);

async function withNativeBaseline(
  tag: string,
  png: Buffer,
  run: () => Promise<void>,
): Promise<void> {
  const path = nativeVisualBaselinePath(MACOS_TARGET, tag);
  const folder = dirname(path);
  await mkdir(folder, { recursive: true });
  await writeFile(path, png);
  try {
    await run();
  } finally {
    await unlink(path);
    for (const candidate of [folder, dirname(folder)]) {
      await rmdir(candidate).catch((error: unknown) => {
        if (
          error instanceof Error &&
          "code" in error &&
          (error.code === "ENOTEMPTY" || error.code === "ENOENT")
        )
          return;
        throw error;
      });
    }
  }
}

test("macOS visual uses W3C element screenshot and local PNG comparison only", async () => {
  const calls: string[] = [];
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot(elementId: string) {
        calls.push(`takeElementScreenshot:${elementId}`);
        return RED_PIXEL_PNG.toString("base64");
      },
      async checkElement() {
        throw new Error("Mac2 must not call browser.checkElement");
      },
      async execute() {
        throw new Error("Mac2 must not execute browser JavaScript");
      },
    },
    false,
  );

  await withNativeBaseline("task9-native-match", RED_PIXEL_PNG, async () => {
    await matchCanvasVisual(MACOS_TARGET, root, "task9-native-match");
  });

  assert.deepEqual(calls, ["takeElementScreenshot:canvas-root"]);
});

test("macOS visual reports a missing renderer baseline and dimension mismatch", async () => {
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return RED_PIXEL_PNG.toString("base64");
      },
    },
    false,
  );

  const missingPath = nativeVisualBaselinePath(
    MACOS_TARGET,
    "task9-native-missing",
  );
  await assert.rejects(
    matchCanvasVisual(MACOS_TARGET, root, "task9-native-missing"),
    new RegExp(
      `Missing macos-metal visual baseline.*${missingPath.replaceAll("/", "\\/")}`,
    ),
  );

  await withNativeBaseline(
    "task9-native-size",
    TWO_RED_PIXELS_PNG,
    async () => {
      await assert.rejects(
        matchCanvasVisual(MACOS_TARGET, root, "task9-native-size"),
        /dimensions differ.*actual 1x1.*baseline 2x1/i,
      );
    },
  );
});

test("visual baseline tags cannot escape the renderer folder", () => {
  assert.throws(
    () => nativeVisualBaselinePath(MACOS_TARGET, "../shared"),
    /safe lowercase kebab-case/,
  );
});
