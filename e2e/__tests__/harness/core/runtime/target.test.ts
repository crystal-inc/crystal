import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import {
  createWdioConfig,
  e2eRoot,
  repoRoot,
} from "../../../../config/createWdioConfig.ts";
import { EXPLICIT_ONLY_SPECS } from "../../../../config/suites.ts";
import {
  configureTarget,
  currentTarget,
  IOS_TARGET,
  MACOS_TARGET,
  setActiveTarget,
  supportsCapability,
  WEB_TARGET,
  targetById,
  type E2ETarget,
} from "../../../../harness/core/runtime/target.ts";
import {
  testAutomationProfile,
  testExecution,
} from "../../../support/executionTestUtils.ts";

// This MUST stay the first test in the file: no target has been configured yet
// (importing the modules above does not register one), so currentTarget() is
// expected to reject. Any test that runs configureTarget()/setActiveTarget()
// before it would mask the failure.
test("currentTarget throws when no target has been configured", () => {
  assert.throws(
    () => currentTarget(),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /No active E2E target/);
      return true;
    },
  );
});

test("initial targets pin a coherent identity and semantic capabilities", () => {
  assert.deepEqual(WEB_TARGET, {
    id: "web-chromium-wasm",
    host: "web",
    os: "web",
    renderer: "wasm",
    supports: [
      "accessibility",
      "pointer",
      "keyboard",
      "scrollWheel",
      "canvasPan",
      "fileImport",
      "visualComparison",
      "webPageExecution",
      "sessionLifecycle",
      "failureEvidence",
    ],
  });
  assert.equal(MACOS_TARGET.renderer, "metal");
  assert.equal(supportsCapability(MACOS_TARGET, "macosShell"), true);
  assert.equal(supportsCapability(WEB_TARGET, "macosShell"), false);
  assert.equal(targetById("macos-metal"), MACOS_TARGET);
  assert.equal(Object.isFrozen(WEB_TARGET), true);
  assert.equal(Object.isFrozen(WEB_TARGET.supports), true);
  assert.equal(Object.isFrozen(MACOS_TARGET), true);
});

test("the target union rejects contradictory platform identity at type-check time", () => {
  // @ts-expect-error An iOS target cannot carry Android/web identity fields.
  const impossible: E2ETarget = {
    id: "ios-simulator",
    host: "web",
    os: "android",
    renderer: "metal",
    supports: IOS_TARGET.supports,
  };
  assert.ok(impossible);
});

test("configureTarget registers the target and returns the same frozen object", () => {
  const configured = configureTarget(WEB_TARGET);

  assert.equal(configured, WEB_TARGET);
  assert.equal(currentTarget(), WEB_TARGET);
  assert.equal(Object.isFrozen(currentTarget()), true);
});

test("setActiveTarget makes currentTarget resolve that exact frozen target", () => {
  setActiveTarget(MACOS_TARGET);

  assert.equal(currentTarget(), MACOS_TARGET);
  assert.equal(Object.isFrozen(currentTarget()), true);
});

test("config and runtime share the same canonical frozen target", () => {
  const configTarget = configureTarget(MACOS_TARGET);

  assert.equal(configTarget, MACOS_TARGET);
  assert.equal(configTarget, currentTarget());
  assert.equal(Object.isFrozen(configTarget), true);
});

test("base WDIO config pins serial execution, artifacts, and renderer baselines", () => {
  const execution = testExecution(WEB_TARGET);
  const config = createWdioConfig(
    WEB_TARGET,
    testAutomationProfile(WEB_TARGET),
    execution,
  );

  assert.equal(config.runner, "local");
  assert.equal(config.framework, "mocha");
  assert.equal(config.maxInstances, 1);
  assert.deepEqual(config.specs, [
    [
      resolve(e2eRoot, "specs/editor/**/*.e2e.ts"),
      ...EXPLICIT_ONLY_SPECS.map((spec) => `!${resolve(e2eRoot, spec)}`),
      `!${resolve(e2eRoot, "specs/editor/persistence.e2e.ts")}`,
    ],
    resolve(e2eRoot, "specs/editor/persistence.e2e.ts"),
  ]);
  assert.equal(config.waitforTimeout, 10_000);
  // Web inherits a per-test timeout floor above every harness wait
  // (READINESS_TIMEOUT_MS = 30s); native configs replace it with a higher one.
  assert.deepEqual(config.mochaOpts, { timeout: 60_000 });
  assert.equal(
    config.outputDir,
    resolve(e2eRoot, "artifacts", execution.profile.key, execution.runId),
  );
  assert.deepEqual(config.reporters, ["spec"]);
  assert.deepEqual(config.services, [
    [
      "visual",
      {
        screenshotPath: resolve(
          e2eRoot,
          "artifacts",
          execution.profile.key,
          execution.runId,
          "visual",
        ),
        formatImageName: "{tag}",
        autoSaveBaseline: false,
      },
    ],
  ]);
});

test("web WDIO config enables baseline writes only for the explicit update flag", () => {
  process.argv.push("--update-visual-baseline");
  try {
    const execution = testExecution(WEB_TARGET);
    const config = createWdioConfig(
      WEB_TARGET,
      testAutomationProfile(WEB_TARGET),
      execution,
    );
    assert.deepEqual(config.services, [
      [
        "visual",
        {
          screenshotPath: resolve(
            e2eRoot,
            "artifacts",
            execution.profile.key,
            execution.runId,
            "visual",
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
  const config = createWdioConfig(
    MACOS_TARGET,
    testAutomationProfile(MACOS_TARGET),
    testExecution(MACOS_TARGET),
  );

  assert.deepEqual(config.services, []);
});

test("web WDIO config binds the built app to a fixed Chromium window", async () => {
  const { config } = await import("../../../../config/targets/web.ts");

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

test("macOS WDIO config binds Appium Mac2 to the packaged Metal app derived from the build output", async () => {
  const { config, execution } =
    await import("../../../../config/targets/macos.ts");

  assert.deepEqual(config.mochaOpts, { timeout: 60_000 });
  assert.deepEqual(config.services, [
    [
      "appium",
      {
        command: "appium",
        logPath: resolve(
          e2eRoot,
          "artifacts",
          execution.profile.key,
          execution.runId,
          "appium",
        ),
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
  // The packaged-app fail-fast is a run-time hook, not a module-load side
  // effect: importing the config for introspection never touches the filesystem.
  assert.equal(typeof config.onPrepare, "function");
});

test("every target config defaults to a credential-free local session", async () => {
  const modules = [
    await import("../../../../config/targets/web.ts"),
    await import("../../../../config/targets/macos.ts"),
    await import("../../../../config/targets/ios.ts"),
    await import("../../../../config/targets/android.ts"),
  ];

  for (const module of modules) {
    assert.equal(module.session.execution, "local");
    assert.equal(module.execution.profile.execution, "local");
    assert.deepEqual(module.session.connection, {});
    assert.equal(Reflect.get(module.config, "user"), undefined);
    assert.equal(Reflect.get(module.config, "key"), undefined);
    assert.equal(Reflect.get(module.config, "hostname"), undefined);
  }

  const iosModule = modules[2];
  assert.ok(iosModule);
  const iosCapability = iosModule.config.capabilities?.[0];
  assert.equal(
    Reflect.get(iosCapability ?? {}, "appium:deviceName"),
    "iPad Pro 11-inch (M5)",
  );
});
