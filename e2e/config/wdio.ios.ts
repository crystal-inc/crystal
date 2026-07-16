import type { AppiumServiceConfig } from "@wdio/appium-service";

import {
  requirePackagedAppPath,
  targetForConfig,
} from "../harness/core/target.js";
import { artifactPath, createWdioConfig } from "./createWdioConfig.js";

/**
 * iOS simulator target — Appium XCUITest driver over the packaged glaze app.
 *
 * The `.app` bundle path is read from `GLAZE_IOS_APP` via
 * `requirePackagedAppPath`, which throws a fail-fast error NAMING the variable
 * if it is unset — BEFORE the Appium service starts. Device/OS profile come from
 * optional env vars with documented defaults; only the artifact path is a hard
 * gate.
 *
 * This is the LOCAL simulator config. A remote farm reuses the SAME target,
 * suites, harness, and specs and differs only in session — see
 * `remoteProvider.ts`.
 */
interface XcuitestCapabilities extends WebdriverIO.Capabilities {
  "appium:automationName": "XCUITest";
  "appium:app": string;
  "appium:deviceName": string;
  "appium:autoAcceptAlerts": boolean;
  "appium:noReset": boolean;
  "appium:showXcodeLog": boolean;
}

const target = targetForConfig("ios-simulator");
const appPath = requirePackagedAppPath(target);
const baseConfig = createWdioConfig(target);
const appiumServiceConfig = {
  command: "appium",
  logPath: artifactPath(target, "appium"),
} satisfies AppiumServiceConfig;

const capabilities = {
  platformName: "iOS",
  "appium:automationName": "XCUITest",
  "appium:app": appPath,
  // Device + OS image profile — recorded here (defaults) and overridable per
  // machine. Boot the exact simulator first so the name resolves unambiguously.
  "appium:deviceName": process.env.GLAZE_IOS_DEVICE ?? "iPhone 15",
  ...(process.env.GLAZE_IOS_VERSION === undefined
    ? {}
    : { "appium:platformVersion": process.env.GLAZE_IOS_VERSION }),
  "appium:autoAcceptAlerts": true,
  "appium:noReset": false,
  "appium:showXcodeLog": true,
} satisfies XcuitestCapabilities;

export const config: WebdriverIO.Config = {
  ...baseConfig,
  mochaOpts: { timeout: 120_000 },
  services: [...(baseConfig.services ?? []), ["appium", appiumServiceConfig]],
  capabilities: [capabilities],
};
