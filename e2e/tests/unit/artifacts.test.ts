import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import type { Frameworks } from "@wdio/types";

import {
  clearActionTrace,
  readActionTrace,
  recordAction,
} from "../../harness/core/actionTrace.js";
import {
  createFailureArtifactHooks,
  failureArtifactDir,
} from "../../harness/core/artifacts.js";
import { MACOS_TARGET, WEB_TARGET } from "../../harness/core/target.js";
import { repoRoot } from "../../config/createWdioConfig.js";

const TEST: Frameworks.Test = {
  type: "test",
  title: "selects + moves",
  parent: "canvas accessibility input",
  fullTitle: "canvas accessibility input / selects + moves",
  fullName: "canvas accessibility input / selects + moves",
  pending: false,
  file: "/repo/e2e/tests/editor/move-node.e2e.ts",
  ctx: {},
};

function result(
  passed: boolean,
  attempts = 0,
  error?: Error,
): Frameworks.TestResult {
  return {
    passed,
    duration: 20,
    retries: { attempts, limit: 2 },
    exception: error?.message ?? "",
    status: passed ? "passed" : "failed",
    error,
  };
}

function driver(
  overrides: Partial<{
    readonly takeScreenshot: () => Promise<string>;
    readonly getPageSource: () => Promise<string>;
    readonly getWindowRect: () => Promise<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    readonly readWebDpr: () => Promise<unknown>;
  }> = {},
) {
  return {
    capabilities: {
      browserName: "chrome",
      browserVersion: "stable",
      "vendor:options": {
        build: "local-proof",
        accessKey: "must-not-leak",
        nested: { authToken: "also-secret" },
      },
    },
    takeScreenshot: async () => Buffer.from("window-png").toString("base64"),
    getPageSource: async () =>
      `<html>${"a".repeat(7_000)}Canvas${"z".repeat(7_000)}</html>`,
    getWindowRect: async () => ({ x: 4, y: 8, width: 1200, height: 800 }),
    readWebDpr: async () => 2,
    ...overrides,
  };
}

async function withTempArtifacts(
  run: (paths: {
    root: string;
    workerLog: (targetId: string) => string;
  }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "glaze-artifacts-"));
  const workerLog = (targetId: string) =>
    join(root, targetId, "move-node.e2e-0-0.log");
  await Promise.all(
    [WEB_TARGET.id, MACOS_TARGET.id].map(async (targetId) => {
      const path = workerLog(targetId);
      await mkdir(resolve(path, ".."), { recursive: true });
      await writeFile(path, "webdriver worker output\n");
    }),
  );
  try {
    await run({ root, workerLog });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("artifact directory is target/test/attempt stable and filesystem safe", () => {
  assert.equal(
    failureArtifactDir(
      WEB_TARGET,
      "canvas accessibility input / selects + moves",
      1,
    ),
    resolve(
      repoRoot,
      "e2e/artifacts/web-chromium-wasm/canvas-accessibility-input-selects-moves/attempt-1",
    ),
  );
  const traversal = failureArtifactDir(
    WEB_TARGET,
    "../../ outside \\ nested / Canvas?!",
    2,
  );
  assert.equal(
    traversal,
    resolve(
      repoRoot,
      "e2e/artifacts/web-chromium-wasm/outside-nested-canvas/attempt-2",
    ),
  );
  assert.throws(() => failureArtifactDir(WEB_TARGET, "test", 0), /attempt/i);
  assert.throws(() => failureArtifactDir(WEB_TARGET, "test", 1.5), /attempt/i);
});

test("failed attempt writes the exact six diagnostic files with a complete immutable trace", async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    clearActionTrace();
    recordAction({
      kind: "drag",
      start: { x: 10, y: 20 },
      end: { x: 130, y: 100 },
      transitions: ["move", "down", "move", "up"],
      outcome: "succeeded",
    });
    const previousLogPath = process.env.WDIO_LOG_PATH;
    process.env.WDIO_LOG_PATH = workerLog(WEB_TARGET.id);
    try {
      const hooks = createFailureArtifactHooks(WEB_TARGET, {
        artifactsRoot: root,
        now: () => new Date("2026-07-15T08:09:10.000Z"),
        driver: driver(),
      });

      const capture = hooks.afterTest(
        TEST,
        {},
        result(false, 1, new Error("original")),
      );
      recordAction({
        kind: "click",
        point: { x: 999, y: 999 },
        transitions: ["move", "down", "up"],
        outcome: "succeeded",
      });
      await capture;
    } finally {
      if (previousLogPath === undefined) delete process.env.WDIO_LOG_PATH;
      else process.env.WDIO_LOG_PATH = previousLogPath;
    }

    const directory = join(
      root,
      WEB_TARGET.id,
      "canvas-accessibility-input-selects-moves",
      "attempt-2",
    );
    assert.deepEqual((await readdir(directory)).sort(), [
      "ax-source.xml-or-html",
      "environment.json",
      "mirror-excerpt.xml-or-html",
      "pointer-actions.json",
      "webdriver.log",
      "window.png",
    ]);
    assert.equal(
      (await readFile(join(directory, "window.png"))).toString(),
      "window-png",
    );
    assert.equal(
      await readFile(join(directory, "webdriver.log"), "utf8"),
      "webdriver worker output\n",
    );
    const source = await readFile(
      join(directory, "ax-source.xml-or-html"),
      "utf8",
    );
    const excerpt = await readFile(
      join(directory, "mirror-excerpt.xml-or-html"),
      "utf8",
    );
    assert.equal(excerpt.length, 12_000);
    assert.match(excerpt, /Canvas/);
    assert.ok(source.length > excerpt.length);
    assert.deepEqual(
      JSON.parse(
        await readFile(join(directory, "pointer-actions.json"), "utf8"),
      ),
      [
        {
          kind: "drag",
          start: { x: 10, y: 20 },
          end: { x: 130, y: 100 },
          transitions: ["move", "down", "move", "up"],
          outcome: "succeeded",
        },
      ],
    );
    assert.deepEqual(
      JSON.parse(await readFile(join(directory, "environment.json"), "utf8")),
      {
        targetId: "web-chromium-wasm",
        expectedRenderer: "wasm",
        capabilities: {
          browserName: "chrome",
          browserVersion: "stable",
          "vendor:options": {
            build: "local-proof",
            accessKey: "[REDACTED]",
            nested: { authToken: "[REDACTED]" },
          },
        },
        windowRect: { x: 4, y: 8, width: 1200, height: 800 },
        dpr: 2,
        timestamp: "2026-07-15T08:09:10.000Z",
      },
    );
    assert.equal(Object.isFrozen(readActionTrace()), true);
  });
});

test("beforeTest clears trace and passing tests do not create artifacts", async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    recordAction({
      kind: "click",
      point: { x: 1, y: 2 },
      transitions: ["move", "down", "up"],
      outcome: "succeeded",
    });
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver(),
    });

    hooks.beforeTest(TEST, {});
    assert.deepEqual(readActionTrace(), []);
    await hooks.afterTest(TEST, {}, result(true));
    assert.deepEqual((await readdir(root)).sort(), [
      MACOS_TARGET.id,
      WEB_TARGET.id,
    ]);
  });
});

test("artifact command failures are isolated and never replace the original test error", async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const original = new Error("product assertion failed");
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver({
        takeScreenshot: async () => {
          throw new Error("screenshot transport failed");
        },
        getWindowRect: async () => {
          throw new Error("window command failed");
        },
      }),
    });
    const failedResult = result(false, 0, original);

    await assert.doesNotReject(hooks.afterTest(TEST, {}, failedResult));
    assert.equal(failedResult.error, original);

    const directory = join(
      root,
      WEB_TARGET.id,
      "canvas-accessibility-input-selects-moves",
      "attempt-1",
    );
    const errors = await readFile(
      join(directory, "artifact-errors.txt"),
      "utf8",
    );
    assert.match(errors, /window\.png.*screenshot transport failed/);
    assert.match(errors, /environment\.json.*window command failed/);
    assert.equal(
      JSON.parse(await readFile(join(directory, "environment.json"), "utf8"))
        .windowRect,
      null,
    );
    assert.ok((await readdir(directory)).includes("pointer-actions.json"));
  });
});

test("Mac2 environment uses its explicit target and never executes browser JavaScript for DPR", async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    let dprReads = 0;
    const nativeDriver = {
      ...driver({
        readWebDpr: async () => {
          dprReads += 1;
          throw new Error("browser JavaScript must not run on Mac2");
        },
      }),
      capabilities: {
        platformName: "Mac",
        "appium:automationName": "Mac2",
        "appium:pixelRatio": 2,
      },
    };
    const hooks = createFailureArtifactHooks(MACOS_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(MACOS_TARGET.id),
      driver: nativeDriver,
    });

    await hooks.afterTest(TEST, {}, result(false));

    const environment = JSON.parse(
      await readFile(
        join(
          root,
          MACOS_TARGET.id,
          "canvas-accessibility-input-selects-moves",
          "attempt-1/environment.json",
        ),
        "utf8",
      ),
    );
    assert.equal(environment.targetId, "macos-metal");
    assert.equal(environment.expectedRenderer, "metal");
    assert.equal(environment.dpr, 2);
    assert.equal(dprReads, 0);
  });
});

test("webdriver log cannot escape the target artifact root through a symlink", async () => {
  await withTempArtifacts(async ({ root }) => {
    const outside = join(root, "outside-worker.log");
    const link = join(root, WEB_TARGET.id, "linked-worker.log");
    await writeFile(outside, "credential-bearing external log");
    await symlink(outside, link);
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: link,
      driver: driver(),
    });

    await hooks.afterTest(TEST, {}, result(false));

    const directory = join(
      root,
      WEB_TARGET.id,
      "canvas-accessibility-input-selects-moves",
      "attempt-1",
    );
    assert.match(
      await readFile(join(directory, "artifact-errors.txt"), "utf8"),
      /webdriver\.log.*inside/i,
    );
    assert.doesNotMatch(
      await readFile(join(directory, "webdriver.log"), "utf8"),
      /credential-bearing/,
    );
  });
});

test("unexpected artifact serialization failures still preserve the original test error", async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const original = new Error("original application failure");
    const brokenDriver = {
      ...driver(),
      capabilities: {
        browserName: "chrome",
        "vendor:options": { nonJsonValue: 1n },
      },
    };
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: brokenDriver,
    });
    const failedResult = result(false, 0, original);

    await assert.doesNotReject(hooks.afterTest(TEST, {}, failedResult));
    assert.equal(failedResult.error, original);
    assert.match(
      await readFile(
        join(
          root,
          WEB_TARGET.id,
          "canvas-accessibility-input-selects-moves",
          "attempt-1/artifact-errors.txt",
        ),
        "utf8",
      ),
      /artifact collection.*BigInt/i,
    );
  });
});

test("real WDIO Mocha hook payload derives its stable title from parent and title", async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver(),
    });
    const actualMochaPayload = {
      title: "selects and moves a canvas object",
      parent: "canvas accessibility input",
    };

    await hooks.afterTest(actualMochaPayload, {}, result(false));

    const directory = join(
      root,
      WEB_TARGET.id,
      "canvas-accessibility-input-selects-and-moves-a-canvas-object",
      "attempt-1",
    );
    assert.deepEqual((await readdir(directory)).sort(), [
      "ax-source.xml-or-html",
      "environment.json",
      "mirror-excerpt.xml-or-html",
      "pointer-actions.json",
      "webdriver.log",
      "window.png",
    ]);
  });
});
