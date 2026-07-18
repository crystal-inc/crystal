import type { AppiumServiceConfig } from "@wdio/appium-service";

import {
  configureTarget,
  MACOS_TARGET,
  packagedAppPath,
  requirePackagedApp,
  type BuildMode,
} from "../harness/core/target.js";
import { configureExecution } from "../harness/core/execution.js";
import { artifactPath, createWdioConfig } from "./createWdioConfig.js";
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from "./executionProfile.js";

interface Mac2Capabilities extends WebdriverIO.Capabilities {
  "appium:appPath": string;
  "appium:automationName": "Mac2";
  "appium:bundleId": string;
  "appium:noReset": boolean;
  "appium:showServerLogs": boolean;
}

const target = configureTarget(MACOS_TARGET);
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, {
      deviceName: process.env.GLAZE_MACOS_DEVICE ?? "Local Mac",
      osVersion: process.env.GLAZE_MACOS_VERSION ?? "managed",
      execution: "local",
    }),
  ),
);
// This config drives the DEBUG Tauri bundle (`e2e:build:macos` runs
// `cargo tauri build --debug`). A release variant is a new script that passes
// `mode: "release"` here — the app path derives from it, no env involved.
const APP_BUILD_MODE: BuildMode = "debug";
const baseConfig = createWdioConfig(target, execution);
const appiumServiceConfig = {
  command: "appium",
  logPath: artifactPath(execution, "appium"),
} satisfies AppiumServiceConfig;
const capabilities = {
  platformName: "Mac",
  "appium:automationName": "Mac2",
  "appium:bundleId": "com.glaze.editor",
  "appium:appPath": packagedAppPath(target, { mode: APP_BUILD_MODE }),
  "appium:noReset": false,
  "appium:showServerLogs": true,
} satisfies Mac2Capabilities;

export const config: WebdriverIO.Config = {
  ...baseConfig,
  // Fail fast BEFORE Appium starts when the packaged app is not built — naming
  // the expected path and the build script (`pnpm e2e:build:macos`).
  onPrepare: () => {
    requirePackagedApp(target, { mode: APP_BUILD_MODE });
  },
  mochaOpts: { timeout: 60_000 },
  services: [...(baseConfig.services ?? []), ["appium", appiumServiceConfig]],
  capabilities: [capabilities],
};
