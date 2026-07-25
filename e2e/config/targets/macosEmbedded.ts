import {
  configureTarget,
  MACOS_TARGET,
  packagedMacosExecutablePath,
  requirePackagedApp,
} from "../../harness/core/runtime/target.ts";
import { configureExecution } from "../../harness/core/runtime/execution.ts";
import {
  configureAutomationProfile,
  MACOS_EMBEDDED_PROFILE,
} from "../../harness/core/runtime/automationProfile.ts";
import { createWdioConfig } from "../createWdioConfig.ts";
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from "../executionProfile.ts";
import { GlazeNativeInputService } from "../../services/nativeInput/GlazeNativeInputService.ts";
import { e2eSpec } from "../suites.ts";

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
      deviceName: process.env.GLAZE_MACOS_DEVICE ?? "Local Mac",
      osVersion: process.env.GLAZE_MACOS_VERSION ?? "managed",
      execution: "local",
    }),
  ),
);
const baseConfig = createWdioConfig(target, automationProfile, execution);
const application = packagedMacosExecutablePath({ mode: "debug" });
const capabilities = {
  browserName: "tauri",
  "tauri:options": { application },
} satisfies TauriEmbeddedCapabilities;

export const config: WebdriverIO.Config = {
  ...baseConfig,
  specs: [
    e2eSpec("specs/editor/creation/create-shapes.macos-embedded.spike.e2e.ts"),
  ],
  maxInstances: 1,
  connectionRetryCount: 0,
  specFileRetries: 0,
  mochaOpts: { timeout: 60_000, retries: 0 },
  services: [
    ["tauri", { driverProvider: "embedded" }],
    GlazeNativeInputService,
  ],
  capabilities: [capabilities],
  onPrepare(): void {
    requirePackagedApp(target, { mode: "debug" });
  },
};
