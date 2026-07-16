import type { AppiumServiceConfig } from "@wdio/appium-service";

import {
  requirePackagedAppPath,
  targetForConfig,
} from "../harness/core/target.js";
import { artifactPath, createWdioConfig } from "./createWdioConfig.js";

/**
 * Android emulator target — Appium UiAutomator2 driver over the packaged glaze
 * app.
 *
 * The app path is read from `GLAZE_ANDROID_APP` via `requirePackagedAppPath`,
 * which throws a fail-fast error NAMING the variable if it is unset — BEFORE the
 * Appium service starts. The AVD name + device profile come from optional env
 * vars with documented defaults; only the artifact path is a hard gate.
 *
 * NOTE: there is no Android product renderer yet (`ANDROID_TARGET.renderer` is a
 * documented placeholder). This config is the predefined transport contract so
 * an Android host slots in without touching any shared scenario. It is the LOCAL
 * emulator config; a remote farm reuses the same target/suites/harness/specs and
 * differs only in session — see `remoteProvider.ts`.
 */
interface UiAutomator2Capabilities extends WebdriverIO.Capabilities {
  "appium:automationName": "UiAutomator2";
  "appium:app": string;
  "appium:deviceName": string;
  "appium:autoGrantPermissions": boolean;
  "appium:noReset": boolean;
}

const target = targetForConfig("android-emulator");
const appPath = requirePackagedAppPath(target);
const baseConfig = createWdioConfig(target);
const appiumServiceConfig = {
  command: "appium",
  logPath: artifactPath(target, "appium"),
} satisfies AppiumServiceConfig;

const capabilities = {
  platformName: "Android",
  "appium:automationName": "UiAutomator2",
  "appium:app": appPath,
  "appium:deviceName": process.env.GLAZE_ANDROID_DEVICE ?? "Android Emulator",
  // Named AVD to boot/attach — recorded here, overridable per machine.
  ...(process.env.GLAZE_ANDROID_AVD === undefined
    ? {}
    : { "appium:avd": process.env.GLAZE_ANDROID_AVD }),
  ...(process.env.GLAZE_ANDROID_VERSION === undefined
    ? {}
    : { "appium:platformVersion": process.env.GLAZE_ANDROID_VERSION }),
  "appium:autoGrantPermissions": true,
  "appium:noReset": false,
} satisfies UiAutomator2Capabilities;

export const config: WebdriverIO.Config = {
  ...baseConfig,
  mochaOpts: { timeout: 120_000 },
  services: [...(baseConfig.services ?? []), ["appium", appiumServiceConfig]],
  capabilities: [capabilities],
};
