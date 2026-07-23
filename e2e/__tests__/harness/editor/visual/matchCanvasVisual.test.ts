import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";
import { encode } from "fast-png";

import {
  MACOS_TARGET,
  WEB_TARGET,
} from "../../../../harness/core/runtime/target.ts";
import {
  clearArtifactErrors,
  readArtifactErrors,
} from "../../../../reporting/failureArtifacts/state.ts";
import {
  macOsVisualArtifactPaths as macOsVisualArtifactPathsCore,
  macOsVisualBaselinePath as macOsVisualBaselinePathCore,
} from "../../../../harness/editor/visual/baselinePaths.ts";
import { matchCanvasVisual as matchCanvasVisualCore } from "../../../../harness/editor/visual/matchCanvasVisual.ts";
import { testExecution } from "../../../support/executionTestUtils.ts";

function matchCanvasVisual(
  target: typeof WEB_TARGET | typeof MACOS_TARGET,
  element: WebdriverIO.Element,
  tag: string,
  baselinesRoot?: string,
) {
  return matchCanvasVisualCore(
    target,
    testExecution(target),
    element,
    tag,
    baselinesRoot,
  );
}

function macOsVisualArtifactPaths(target: typeof MACOS_TARGET, tag: string) {
  return macOsVisualArtifactPathsCore(target, testExecution(target), tag);
}

function macOsVisualBaselinePath(
  target: typeof MACOS_TARGET,
  tag: string,
  baselinesRoot?: string,
) {
  return macOsVisualBaselinePathCore(
    target,
    testExecution(target),
    tag,
    baselinesRoot,
  );
}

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

function indexedPixelPng(
  color: readonly [number, number, number, number],
): Buffer {
  return Buffer.from(
    encode({
      width: 1,
      height: 1,
      channels: 1,
      depth: 8,
      data: Uint8Array.of(0),
      palette: [[...color]],
    }),
  );
}

function rgbaRowPng(width: number, differentPixels: number): Buffer {
  const data = new Uint8Array(width * 4);
  for (let pixel = 0; pixel < width; pixel += 1) {
    const offset = pixel * 4;
    data[offset] = pixel < differentPixels ? 0 : 255;
    data[offset + 1] = 0;
    data[offset + 2] = pixel < differentPixels ? 255 : 0;
    data[offset + 3] = 255;
  }
  return Buffer.from(encode({ width, height: 1, channels: 4, depth: 8, data }));
}

function imagePng(channels: 1 | 2 | 3 | 4, data: readonly number[]): Buffer {
  return Buffer.from(
    encode({
      width: 1,
      height: 1,
      channels,
      depth: 8,
      data: Uint8Array.from(data),
    }),
  );
}

/**
 * Run `run` against a throwaway native baselines root (an `mkdtemp` dir), so a
 * unit test never reads from or writes into the COMMITTED `baselines/` tree. The
 * injected root is threaded to `matchCanvasVisual` / `macOsVisualBaselinePath`
 * as their trailing `baselinesRoot` argument.
 */
async function withTempBaselinesRoot(
  run: (baselinesRoot: string) => Promise<void>,
): Promise<void> {
  const baselinesRoot = await mkdtemp(join(tmpdir(), "glaze-e2e-baselines-"));
  try {
    await run(baselinesRoot);
  } finally {
    await rm(baselinesRoot, { recursive: true, force: true });
  }
}

/** Seed a native baseline PNG under a temp root, then run `run` with that root. */
async function withNativeBaseline(
  tag: string,
  png: Buffer,
  run: (baselinesRoot: string) => Promise<void>,
): Promise<void> {
  await withTempBaselinesRoot(async (baselinesRoot) => {
    const path = macOsVisualBaselinePath(MACOS_TARGET, tag, baselinesRoot);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, png);
    await run(baselinesRoot);
  });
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

  await withNativeBaseline(
    "task9-native-match",
    RED_PIXEL_PNG,
    async (baselinesRoot) => {
      await matchCanvasVisual(
        MACOS_TARGET,
        root,
        "task9-native-match",
        baselinesRoot,
      );
    },
  );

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

  await withTempBaselinesRoot(async (baselinesRoot) => {
    const missingPath = macOsVisualBaselinePath(
      MACOS_TARGET,
      "task9-native-missing",
      baselinesRoot,
    );
    await assert.rejects(
      matchCanvasVisual(
        MACOS_TARGET,
        root,
        "task9-native-missing",
        baselinesRoot,
      ),
      new RegExp(
        `Missing ${testExecution(MACOS_TARGET).profile.visualBaselineKey} visual baseline.*${missingPath.replaceAll("/", "\\/")}`,
      ),
    );
  });

  await withNativeBaseline(
    "task9-native-size",
    TWO_RED_PIXELS_PNG,
    async (baselinesRoot) => {
      await assert.rejects(
        matchCanvasVisual(
          MACOS_TARGET,
          root,
          "task9-native-size",
          baselinesRoot,
        ),
        /dimensions differ.*actual 1x1.*baseline 2x1/i,
      );
    },
  );
});

test("macOS missing baseline preserves the renderer-keyed actual for review", async () => {
  const tag = "task10-native-missing-evidence";
  const paths = macOsVisualArtifactPaths(MACOS_TARGET, tag);
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return RED_PIXEL_PNG.toString("base64");
      },
    },
    false,
  );

  try {
    await withTempBaselinesRoot(async (baselinesRoot) => {
      await assert.rejects(
        matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot),
        /Missing macos-metal-[a-f0-9]{16} visual baseline/,
      );
    });
    assert.deepEqual(await readFile(paths.actual), RED_PIXEL_PNG);
    await assert.rejects(
      readFile(paths.expected),
      (error: unknown) =>
        error instanceof Error && "code" in error && error.code === "ENOENT",
    );
  } finally {
    await unlink(paths.actual).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return;
      throw error;
    });
    await rmdir(dirname(paths.actual)).catch((error: unknown) => {
      if (
        error instanceof Error &&
        "code" in error &&
        (error.code === "ENOTEMPTY" || error.code === "ENOENT")
      )
        return;
      throw error;
    });
  }
});

test("macOS missing-baseline write errors are registered without replacing the assertion", async () => {
  const tag = "task10-native-missing-write-error";
  const paths = macOsVisualArtifactPaths(MACOS_TARGET, tag);
  await mkdir(paths.actual, { recursive: true });
  clearArtifactErrors();
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return RED_PIXEL_PNG.toString("base64");
      },
    },
    false,
  );

  try {
    await withTempBaselinesRoot(async (baselinesRoot) => {
      await assert.rejects(
        matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot),
        /Missing macos-metal-[a-f0-9]{16} visual baseline/,
      );
    });
    assert.match(
      readArtifactErrors().join("\n"),
      /visual\/actual\/task10-native-missing-write-error\.png.*(?:EISDIR|directory)/i,
    );
  } finally {
    clearArtifactErrors();
    await rm(dirname(paths.actual), { recursive: true, force: true });
  }
});

test("macOS visual failure writes renderer-keyed actual and diff diagnostics", async () => {
  const tag = "task10-native-diagnostics";
  const red = imagePng(4, [255, 0, 0, 255]);
  const blue = imagePng(4, [0, 0, 255, 255]);
  const paths = macOsVisualArtifactPaths(MACOS_TARGET, tag);
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return blue.toString("base64");
      },
    },
    false,
  );

  try {
    await withNativeBaseline(tag, red, async (baselinesRoot) => {
      await assert.rejects(
        matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot),
        /differs by 100%/,
      );
      assert.deepEqual(await readFile(paths.actual), blue);
      assert.deepEqual(await readFile(paths.expected), red);
      assert.ok((await readFile(paths.diff)).length > 0);
      assert.match(
        paths.actual,
        /artifacts\/macos-metal-[a-f0-9]{16}\/unit-run\/visual\/actual/,
      );
      assert.match(
        paths.expected,
        /artifacts\/macos-metal-[a-f0-9]{16}\/unit-run\/visual\/expected/,
      );
      assert.match(
        paths.diff,
        /artifacts\/macos-metal-[a-f0-9]{16}\/unit-run\/visual\/diff/,
      );
    });
  } finally {
    for (const path of [paths.actual, paths.expected, paths.diff]) {
      await unlink(path).catch((error: unknown) => {
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return;
        throw error;
      });
    }
    for (const folder of [
      dirname(paths.actual),
      dirname(paths.expected),
      dirname(paths.diff),
    ]) {
      await rmdir(folder).catch((error: unknown) => {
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
});

test("macOS visual preserves its primary mismatch while registering rejected diagnostic writes", async () => {
  const tag = "task10-native-diagnostic-write-error";
  const red = imagePng(4, [255, 0, 0, 255]);
  const blue = imagePng(4, [0, 0, 255, 255]);
  const paths = macOsVisualArtifactPaths(MACOS_TARGET, tag);
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return blue.toString("base64");
      },
    },
    false,
  );
  clearArtifactErrors();
  await mkdir(paths.actual, { recursive: true });

  try {
    await withNativeBaseline(tag, red, async (baselinesRoot) => {
      await assert.rejects(
        matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot),
        /differs by 100%/,
      );
      assert.match(
        readArtifactErrors().join("\n"),
        /visual\/actual\/task10-native-diagnostic-write-error\.png.*(?:EISDIR|directory)/i,
      );
    });
  } finally {
    clearArtifactErrors();
    await Promise.all(
      [paths.actual, paths.expected, paths.diff].map((path) =>
        rm(dirname(path), { recursive: true, force: true }),
      ),
    );
  }
});

test("macOS visual enforces the 0.5 percent native mismatch boundary", async () => {
  const baseline = rgbaRowPng(200, 0);
  const actual = rgbaRowPng(200, 1);
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return actual.toString("base64");
      },
    },
    false,
  );

  await withNativeBaseline(
    "task9-native-threshold",
    baseline,
    async (baselinesRoot) => {
      await matchCanvasVisual(
        MACOS_TARGET,
        root,
        "task9-native-threshold",
        baselinesRoot,
      );
    },
  );

  const excessiveBaseline = rgbaRowPng(199, 0);
  const excessiveActual = rgbaRowPng(199, 1);
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return excessiveActual.toString("base64");
      },
    },
    false,
  );
  await withNativeBaseline(
    "task9-native-excessive",
    excessiveBaseline,
    async (baselinesRoot) => {
      await assert.rejects(
        matchCanvasVisual(
          MACOS_TARGET,
          root,
          "task9-native-excessive",
          baselinesRoot,
        ),
        /differs by 0\.5025125628140703%.*maximum is 0\.5%/,
      );
    },
  );
});

test("macOS visual normalizes both accepted 8-bit PNG representations (RGB and RGBA)", async () => {
  const baseline = imagePng(4, [128, 128, 128, 255]);
  const representations = [
    ["rgb", imagePng(3, [128, 128, 128])],
    ["rgba", imagePng(4, [128, 128, 128, 255])],
  ] as const;

  for (const [representation, actual] of representations) {
    _setGlobal(
      "browser",
      {
        async takeElementScreenshot() {
          return actual.toString("base64");
        },
      },
      false,
    );
    const tag = `task9-representation-${representation}`;
    await withNativeBaseline(tag, baseline, async (baselinesRoot) => {
      await matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot);
    });
  }
});

test("macOS visual fails loud on PNG shapes a real screenshot cannot be", async () => {
  const baseline = imagePng(4, [128, 128, 128, 255]);
  const unsupported = [
    ["grayscale", imagePng(1, [128])],
    ["grayscale-alpha", imagePng(2, [128, 255])],
    ["indexed", indexedPixelPng([128, 128, 128, 255])],
  ] as const;

  for (const [shape, actual] of unsupported) {
    const tag = `task-unsupported-${shape}`;
    const paths = macOsVisualArtifactPaths(MACOS_TARGET, tag);
    _setGlobal(
      "browser",
      {
        async takeElementScreenshot() {
          return actual.toString("base64");
        },
      },
      false,
    );
    try {
      await withNativeBaseline(tag, baseline, async (baselinesRoot) => {
        await assert.rejects(
          matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot),
          /must be an 8-bit RGB or RGBA PNG/,
        );
      });
    } finally {
      await Promise.all(
        [paths.actual, paths.expected, paths.diff].map((path) =>
          rm(dirname(path), { recursive: true, force: true }),
        ),
      );
    }
  }
});

test("native baseline update validates the screenshot before writing it", async () => {
  const tag = "task9-invalid-update";
  _setGlobal(
    "browser",
    {
      async takeElementScreenshot() {
        return Buffer.from("not a png").toString("base64");
      },
    },
    false,
  );

  process.argv.push("--update-visual-baseline");
  try {
    await withTempBaselinesRoot(async (baselinesRoot) => {
      const path = macOsVisualBaselinePath(MACOS_TARGET, tag, baselinesRoot);
      await assert.rejects(
        matchCanvasVisual(MACOS_TARGET, root, tag, baselinesRoot),
        /Actual Mac2 canvas screenshot is not a valid PNG/,
      );
      await assert.rejects(
        readFile(path),
        (error: unknown) =>
          error instanceof Error && "code" in error && error.code === "ENOENT",
      );
    });
  } finally {
    process.argv.splice(
      process.argv.lastIndexOf("--update-visual-baseline"),
      1,
    );
  }
});

test("visual baseline tags cannot escape the renderer folder", () => {
  assert.throws(
    () => macOsVisualBaselinePath(MACOS_TARGET, "../shared"),
    /safe lowercase kebab-case/,
  );
});
