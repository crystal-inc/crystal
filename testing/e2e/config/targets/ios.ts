import type { AppiumServiceConfig } from '@wdio/appium-service';

import {
  configureTarget,
  IOS_TARGET,
  packagedAppPath,
  requirePackagedApp,
  type BuildMode,
} from '../../harness/core/runtime/target.ts';
import { configureExecution } from '../../harness/core/runtime/execution.ts';
import {
  configureAutomationProfile,
  IOS_APPIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import {
  artifactPath,
  createWdioConfig,
  E2E_TEST_TIMEOUT_MS,
} from '../createWdioConfig.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../executionProfile.ts';
import {
  composeSessionConfig,
  resolveRemoteSession,
} from '../remoteProvider.ts';

/**
 * iOS simulator target — Appium XCUITest driver over the packaged crystal app.
 *
 * The `.app` bundle path is DERIVED from the deterministic simulator
 * build-output location (`packagedAppPath`); `onPrepare` fail-fasts NAMING the
 * expected path + build script if the artifact is absent — BEFORE the Appium
 * service starts. Device/OS profile come from optional env vars with documented
 * defaults (per-machine runtime knobs, not the target/artifact); only the
 * artifact is a hard gate.
 *
 * This is the LOCAL simulator config. A remote farm reuses the SAME target,
 * suites, harness, and specs and differs only in session — see
 * `remoteProvider.ts`.
 */
interface XcuitestCapabilities extends WebdriverIO.Capabilities {
  'appium:automationName': 'XCUITest';
  'appium:app': string;
  'appium:deviceName': string;
  'appium:autoAcceptAlerts': boolean;
  'appium:noReset': boolean;
  'appium:showXcodeLog': boolean;
}

const target = configureTarget(IOS_TARGET);
const automationProfile = configureAutomationProfile(
  target,
  IOS_APPIUM_PROFILE,
);
const remote = resolveRemoteSession();
const deviceName = process.env.CRYSTAL_IOS_DEVICE ?? 'iPad Pro 11-inch (M5)';
const osVersion = process.env.CRYSTAL_IOS_VERSION ?? 'managed';
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, automationProfile, {
      deviceName,
      osVersion,
      execution: remote === null ? 'local' : 'remote',
    }),
  ),
);
const APP_BUILD_MODE: BuildMode = 'debug';
const appPath = packagedAppPath(target, { mode: APP_BUILD_MODE });
const baseConfig = createWdioConfig(target, automationProfile, execution);
const appiumServiceConfig = {
  command: 'appium',
  logPath: artifactPath(execution, 'appium'),
} satisfies AppiumServiceConfig;

const capabilities = {
  platformName: 'iOS',
  'appium:automationName': 'XCUITest',
  'appium:app': appPath,
  // Device + OS image profile — recorded here (defaults) and overridable per
  // machine. Boot the exact simulator first so the name resolves unambiguously.
  'appium:deviceName': deviceName,
  ...(process.env.CRYSTAL_IOS_VERSION === undefined
    ? {}
    : { 'appium:platformVersion': osVersion }),
  'appium:autoAcceptAlerts': true,
  'appium:noReset': false,
  'appium:showXcodeLog': true,
} satisfies XcuitestCapabilities;
export const session = composeSessionConfig({
  remote,
  capabilities,
  localServices: [['appium', appiumServiceConfig]],
  localOnPrepare: () => {
    requirePackagedApp(target, { mode: APP_BUILD_MODE });
  },
  appCapability: 'appium:app',
});

export const config: WebdriverIO.Config = {
  ...baseConfig,
  ...session.connection,
  ...(session.onPrepare === undefined ? {} : { onPrepare: session.onPrepare }),
  mochaOpts: { timeout: E2E_TEST_TIMEOUT_MS },
  services: [...(baseConfig.services ?? []), ...session.services],
  capabilities: session.capabilities,
};
