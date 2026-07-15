import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import {
  createWdioConfig,
  e2eRoot,
  repoRoot,
} from "../../config/createWdioConfig.js";
import {
  currentTarget,
  MACOS_TARGET,
  WEB_TARGET,
  targetById,
  targetForConfig,
} from "../../harness/core/target.js";

function withTargetEnv(value: string | undefined, run: () => void): void {
  const previous = process.env.GLAZE_E2E_TARGET;

  if (value === undefined) {
    delete process.env.GLAZE_E2E_TARGET;
  } else {
    process.env.GLAZE_E2E_TARGET = value;
  }

  try {
    run();
  } finally {
    if (previous === undefined) {
      delete process.env.GLAZE_E2E_TARGET;
    } else {
      process.env.GLAZE_E2E_TARGET = previous;
    }
  }
}

async function withTargetEnvAsync<T>(
  value: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = process.env.GLAZE_E2E_TARGET;
  process.env.GLAZE_E2E_TARGET = value;

  try {
    return await run();
  } finally {
    if (previous === undefined) {
      delete process.env.GLAZE_E2E_TARGET;
    } else {
      process.env.GLAZE_E2E_TARGET = previous;
    }
  }
}

test("initial targets pin host, renderer, input, and baseline identity", () => {
  assert.deepEqual(WEB_TARGET, {
    id: "web-chromium-wasm",
    host: "web",
    os: "web",
    renderer: "wasm",
    input: "mouse-keyboard",
    baselineKey: "web-chromium-wasm",
  });
  assert.equal(MACOS_TARGET.renderer, "metal");
  assert.equal(targetById("macos-metal"), MACOS_TARGET);
  assert.equal(Object.isFrozen(WEB_TARGET), true);
  assert.equal(Object.isFrozen(MACOS_TARGET), true);
});

test("currentTarget returns the configured frozen target", () => {
  withTargetEnv("web-chromium-wasm", () => {
    assert.equal(currentTarget(), WEB_TARGET);
    assert.equal(Object.isFrozen(currentTarget()), true);
  });
});

test("currentTarget rejects a missing or unknown target and lists valid IDs", () => {
  for (const value of [undefined, "future-target"]) {
    withTargetEnv(value, () => {
      assert.throws(
        () => currentTarget(),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /web-chromium-wasm/);
          assert.match(error.message, /macos-metal/);
          return true;
        },
      );
    });
  }
});

test("platform config rejects a target that differs from the environment", () => {
  withTargetEnv("web-chromium-wasm", () => {
    assert.throws(
      () => targetForConfig("macos-metal"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /expected.*macos-metal/i);
        assert.match(error.message, /received.*web-chromium-wasm/i);
        return true;
      },
    );
  });
});

test("platform config and runtime share the same canonical frozen target", () => {
  withTargetEnv("macos-metal", () => {
    const configTarget = targetForConfig("macos-metal");

    assert.equal(configTarget, MACOS_TARGET);
    assert.equal(configTarget, currentTarget());
    assert.equal(Object.isFrozen(configTarget), true);
  });
});

test("base WDIO config pins serial execution, artifacts, and renderer baselines", () => {
  const config = createWdioConfig(WEB_TARGET);

  assert.equal(config.runner, "local");
  assert.equal(config.framework, "mocha");
  assert.equal(config.maxInstances, 1);
  assert.deepEqual(config.specs, [
    resolve(e2eRoot, "tests/editor/**/*.e2e.ts"),
  ]);
  assert.equal(config.waitforTimeout, 10_000);
  assert.equal(
    config.outputDir,
    resolve(e2eRoot, "artifacts/web-chromium-wasm"),
  );
  assert.deepEqual(config.reporters, ["spec"]);
  assert.deepEqual(config.services, [
    [
      "visual",
      {
        baselineFolder: resolve(e2eRoot, "baselines/web-chromium-wasm"),
        screenshotPath: resolve(e2eRoot, "artifacts/web-chromium-wasm/visual"),
        formatImageName: "{tag}",
        autoSaveBaseline: false,
      },
    ],
  ]);
});

test("web WDIO config enables baseline writes only for the explicit update flag", () => {
  process.argv.push("--update-visual-baseline");
  try {
    const config = createWdioConfig(WEB_TARGET);
    assert.deepEqual(config.services, [
      [
        "visual",
        {
          baselineFolder: resolve(e2eRoot, "baselines/web-chromium-wasm"),
          screenshotPath: resolve(
            e2eRoot,
            "artifacts/web-chromium-wasm/visual",
          ),
          formatImageName: "{tag}",
          autoSaveBaseline: true,
        },
      ],
    ]);
  } finally {
    process.argv.splice(
      process.argv.lastIndexOf("--update-visual-baseline"),
      1,
    );
  }
});

test("native base WDIO config does not initialize the web visual service", () => {
  const config = createWdioConfig(MACOS_TARGET);

  assert.deepEqual(config.services, []);
});

test("web WDIO config binds the built app to a fixed Chromium window", async () => {
  await withTargetEnvAsync("web-chromium-wasm", async () => {
    const { config } = await import("../../config/wdio.web.js");

    assert.equal(config.baseUrl, "http://127.0.0.1:4173");
    assert.deepEqual(config.services?.at(1), [
      "static-server",
      {
        folders: [
          {
            mount: "/",
            path: resolve(repoRoot, "apps/web/dist"),
          },
        ],
        port: 4173,
      },
    ]);
    assert.deepEqual(config.capabilities, [
      {
        browserName: "chrome",
        webSocketUrl: true,
        "goog:chromeOptions": {
          args: ["--window-size=1200,800"],
        },
      },
    ]);
  });
});

test("macOS WDIO config binds Appium Mac2 to the packaged Metal app", async () => {
  await withTargetEnvAsync("macos-metal", async () => {
    const { config } = await import("../../config/wdio.macos.js");

    assert.deepEqual(config.mochaOpts, { timeout: 30_000 });
    assert.deepEqual(config.services, [
      [
        "appium",
        {
          command: "appium",
          logPath: resolve(e2eRoot, "artifacts/macos-metal/appium"),
        },
      ],
    ]);
    assert.deepEqual(config.capabilities, [
      {
        platformName: "Mac",
        "appium:automationName": "Mac2",
        "appium:bundleId": "com.glaze.editor",
        "appium:appPath": resolve(
          repoRoot,
          "apps/native/src-tauri/target/debug/bundle/macos/glaze.app",
        ),
        "appium:noReset": false,
        "appium:showServerLogs": true,
      },
    ]);
  });
});
