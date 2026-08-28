import { resolve } from "node:path";

import {
  configureTarget,
  MACOS_TARGET,
} from "../../harness/core/runtime/target.ts";
import { configureExecution } from "../../harness/core/runtime/execution.ts";
import {
  configureAutomationProfile,
  MACOS_EMBEDDED_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import {
  createWdioConfig,
  E2E_TEST_TIMEOUT_MS,
} from "../createWdioConfig.ts";
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from "../executionProfile.ts";
import { CrystalNativeRuntimeService } from "../../services/nativeRuntime/CrystalNativeRuntimeService.ts";
import { parseProfileScope } from "../profileScope.ts";
import {
  assertPackagedNativeBundle,
  NATIVE_APP_BUNDLE_ID,
  NATIVE_E2E_APP_BUNDLE_PATH,
} from "../nativeAppBundle.ts";
import {
  assertNativeAppDataIsolation,
  NATIVE_E2E_APP_DATA,
} from "../nativeAppDataIsolation.ts";

interface TauriEmbeddedCapabilities extends WebdriverIO.Capabilities {
  browserName: "tauri";
  "tauri:options": {
    application: string;
  };
}

const target = configureTarget(MACOS_TARGET);
const automationProfile = configureAutomationProfile(
  target,
  MACOS_EMBEDDED_PROFILE,
);
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, automationProfile, {
      deviceName: process.env.CRYSTAL_MACOS_DEVICE ?? "Local Mac",
      osVersion: process.env.CRYSTAL_MACOS_VERSION ?? "managed",
      execution: "local",
    }),
  ),
);
const profileScope = parseProfileScope(process.argv);
const baseConfig = createWdioConfig(
  target,
  automationProfile,
  execution,
  profileScope,
);
const application = resolve(
  NATIVE_E2E_APP_BUNDLE_PATH,
  "Contents",
  "MacOS",
  "Crystal",
);
const capabilities = {
  browserName: "tauri",
  "tauri:options": { application },
} satisfies TauriEmbeddedCapabilities;
assertNativeAppDataIsolation(NATIVE_E2E_APP_DATA);

export const config: WebdriverIO.Config = {
  ...baseConfig,
  maxInstances: 1,
  connectionRetryCount: 0,
  specFileRetries: 0,
  // A creation spec intentionally runs its full matrix in one independently
  // reported `it`. Native WebKit commands are slower than Chromium, so keep the
  // test-level ceiling above that matrix while individual harness waits retain
  // the shared 10s failure budget.
  mochaOpts: { timeout: E2E_TEST_TIMEOUT_MS, retries: 0 },
  services: [
    [
      "tauri",
      {
        appArgs: [
          "-ApplePersistenceIgnoreState",
          "YES",
          "--crystal-e2e-app-data-dir",
          NATIVE_E2E_APP_DATA.appDataPath,
        ],
        driverProvider: "embedded",
      },
    ],
    [
      CrystalNativeRuntimeService,
      { applicationPath: NATIVE_E2E_APP_BUNDLE_PATH },
    ],
  ],
  capabilities: [capabilities],
  onPrepare(): void {
    assertPackagedNativeBundle(
      NATIVE_E2E_APP_BUNDLE_PATH,
      NATIVE_APP_BUNDLE_ID,
      NATIVE_E2E_APP_DATA,
    );
  },
};
