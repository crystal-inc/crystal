import type { AppiumServiceConfig } from "@wdio/appium-service";

import {
  configureTarget,
  MACOS_TARGET,
  packagedAppPath,
  requirePackagedApp,
  type BuildMode,
} from "../../harness/core/runtime/target.ts";
import { configureExecution } from "../../harness/core/runtime/execution.ts";
import {
  configureAutomationProfile,
  MACOS_MAC2_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import {
  artifactPath,
  createWdioConfig,
  E2E_TEST_TIMEOUT_MS,
} from "../createWdioConfig.ts";
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from "../executionProfile.ts";
import {
  composeSessionConfig,
  resolveRemoteSession,
} from "../remoteProvider.ts";
import { parseProfileScope } from "../profileScope.ts";
import { CrystalNativeRuntimeService } from "../../services/nativeRuntime/CrystalNativeRuntimeService.ts";
import {
  MAC2_NATIVE_RUNTIME_PORT,
  mac2NativeRuntimeBaseUrl,
} from "../../services/nativeRuntime/directEval.ts";
import {
  assertPackagedNativeBundleIsolation,
  assertNativeAppIsolation,
  NATIVE_E2E_ISOLATION,
} from "../nativeAppIsolation.ts";

interface Mac2Capabilities extends WebdriverIO.Capabilities {
  "appium:appPath": string;
  "appium:automationName": "Mac2";
  "appium:bundleId": string;
  "appium:noReset": boolean;
  "appium:showServerLogs": boolean;
  "appium:environment": {
    readonly TAURI_WEBDRIVER_PORT: string;
    readonly CRYSTAL_E2E_APP_DATA_DIR: string;
  };
}

const target = configureTarget(MACOS_TARGET);
const automationProfile = configureAutomationProfile(
  target,
  MACOS_MAC2_PROFILE,
);
const remote = resolveRemoteSession();
if (remote !== null) {
  throw new Error(
    "Remote macos-mac2 execution is unavailable because the native E2E runtime side-channel is loopback-only; configure an explicit remote side-channel before enabling this profile",
  );
}
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, automationProfile, {
      deviceName: process.env.CRYSTAL_MACOS_DEVICE ?? "Local Mac",
      osVersion: process.env.CRYSTAL_MACOS_VERSION ?? "managed",
      execution: remote === null ? "local" : "remote",
    }),
  ),
);
// This config drives the DEBUG Tauri bundle (`e2e:build:macos` runs
// `cargo tauri build --debug`). A release variant is a new script that passes
// `mode: "release"` here — the app path derives from it, no env involved.
const APP_BUILD_MODE: BuildMode = "debug";
const profileScope = parseProfileScope(process.argv);
const baseConfig = createWdioConfig(
  target,
  automationProfile,
  execution,
  profileScope,
);
const appiumServiceConfig = {
  command: "appium",
  logPath: artifactPath(execution, "appium"),
} satisfies AppiumServiceConfig;
const capabilities = {
  platformName: "Mac",
  "appium:automationName": "Mac2",
  "appium:bundleId": NATIVE_E2E_ISOLATION.bundleId,
  "appium:appPath": packagedAppPath(target, { mode: APP_BUILD_MODE }),
  "appium:noReset": false,
  "appium:showServerLogs": true,
  "appium:environment": {
    TAURI_WEBDRIVER_PORT: String(MAC2_NATIVE_RUNTIME_PORT),
    CRYSTAL_E2E_APP_DATA_DIR: NATIVE_E2E_ISOLATION.appDataPath,
  },
} satisfies Mac2Capabilities;
assertNativeAppIsolation(NATIVE_E2E_ISOLATION);
export const session = composeSessionConfig({
  remote,
  capabilities,
  localServices: [["appium", appiumServiceConfig]],
  localOnPrepare: () => {
    const appBundle = requirePackagedApp(target, { mode: APP_BUILD_MODE });
    assertPackagedNativeBundleIsolation(
      appBundle,
      NATIVE_E2E_ISOLATION,
    );
  },
  appCapability: "appium:appPath",
});

export const config: WebdriverIO.Config = {
  ...baseConfig,
  ...session.connection,
  ...(session.onPrepare === undefined ? {} : { onPrepare: session.onPrepare }),
  mochaOpts: { timeout: E2E_TEST_TIMEOUT_MS },
  services: [
    ...(baseConfig.services ?? []),
    ...session.services,
    [
      CrystalNativeRuntimeService,
      { directEval: { baseUrl: mac2NativeRuntimeBaseUrl() } },
    ],
  ],
  capabilities: session.capabilities,
};
