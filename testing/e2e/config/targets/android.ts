import type { AppiumServiceConfig } from '@wdio/appium-service';

import {
  ANDROID_TARGET,
  configureTarget,
  packagedAppPath,
  requirePackagedApp,
  type BuildMode,
} from '../../harness/core/runtime/target.ts';
import { configureExecution } from '../../harness/core/runtime/execution.ts';
import {
  ANDROID_APPIUM_PROFILE,
  configureAutomationProfile,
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
 * Android emulator target — Appium UiAutomator2 driver over the packaged crystal
 * app.
 *
 * The app path is DERIVED from the deterministic emulator build-output location
 * (`packagedAppPath`); `onPrepare` fail-fasts NAMING the expected path + build
 * script if the artifact is absent — BEFORE the Appium service starts. The AVD
 * name + device profile come from optional env vars with documented defaults
 * (per-machine runtime knobs, not the target/artifact); only the artifact is a
 * hard gate.
 *
 * NOTE: there is no Android product renderer yet (`ANDROID_TARGET.renderer` is a
 * documented placeholder). This config is the predefined transport contract so
 * an Android host slots in without touching any shared scenario. It is the LOCAL
 * emulator config; a remote farm reuses the same target/suites/harness/specs and
 * differs only in session — see `remoteProvider.ts`.
 */
interface UiAutomator2Capabilities extends WebdriverIO.Capabilities {
  'appium:automationName': 'UiAutomator2';
  'appium:app': string;
  'appium:deviceName': string;
  'appium:autoGrantPermissions': boolean;
  'appium:noReset': boolean;
}

const target = configureTarget(ANDROID_TARGET);
const automationProfile = configureAutomationProfile(
  target,
  ANDROID_APPIUM_PROFILE,
);
const remote = resolveRemoteSession();
const deviceName = process.env.CRYSTAL_ANDROID_DEVICE ?? 'Android Emulator';
const osVersion = process.env.CRYSTAL_ANDROID_VERSION ?? 'managed';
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
  platformName: 'Android',
  'appium:automationName': 'UiAutomator2',
  'appium:app': appPath,
  'appium:deviceName': deviceName,
  // Named AVD to boot/attach — recorded here, overridable per machine.
  ...(process.env.CRYSTAL_ANDROID_AVD === undefined
    ? {}
    : { 'appium:avd': process.env.CRYSTAL_ANDROID_AVD }),
  ...(process.env.CRYSTAL_ANDROID_VERSION === undefined
    ? {}
    : { 'appium:platformVersion': osVersion }),
  'appium:autoGrantPermissions': true,
  'appium:noReset': false,
} satisfies UiAutomator2Capabilities;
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
