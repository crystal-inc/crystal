import { resolve } from "node:path";

import type { AppiumServiceConfig } from "@wdio/appium-service";

import { targetForConfig } from "../harness/core/target.js";
import {
  artifactPath,
  createWdioConfig,
  repoRoot,
} from "./createWdioConfig.js";

interface Mac2Capabilities extends WebdriverIO.Capabilities {
  "appium:appPath": string;
  "appium:automationName": "Mac2";
  "appium:bundleId": string;
  "appium:noReset": boolean;
  "appium:showServerLogs": boolean;
}

const target = targetForConfig("macos-metal");
const baseConfig = createWdioConfig(target);
const appiumServiceConfig = {
  command: "appium",
  logPath: artifactPath(target, "appium"),
} satisfies AppiumServiceConfig;
const capabilities = {
  platformName: "Mac",
  "appium:automationName": "Mac2",
  "appium:bundleId": "com.glaze.editor",
  "appium:appPath": resolve(
    repoRoot,
    "apps/native/src-tauri/target/debug/bundle/macos/glaze.app",
  ),
  "appium:noReset": false,
  "appium:showServerLogs": true,
} satisfies Mac2Capabilities;

export const config: WebdriverIO.Config = {
  ...baseConfig,
  mochaOpts: { timeout: 60_000 },
  services: [...(baseConfig.services ?? []), ["appium", appiumServiceConfig]],
  capabilities: [capabilities],
};
