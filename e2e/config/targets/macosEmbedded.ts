import {
  configureTarget,
  MACOS_TARGET,
} from '../../harness/core/runtime/target.ts';
import { configureExecution } from '../../harness/core/runtime/execution.ts';
import {
  configureAutomationProfile,
  MACOS_EMBEDDED_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { createWdioConfig, E2E_TEST_TIMEOUT_MS } from '../createWdioConfig.ts';
import {
  createExecutionContext,
  createTargetExecutionProfile,
} from '../executionProfile.ts';
import { CrystalNativeRuntimeService } from '../../services/nativeRuntime/CrystalNativeRuntimeService.ts';
import { EmbeddedLocatorService } from '../../services/embeddedWebdriver/EmbeddedLocatorService.ts';
import { parseProfileScope } from '../profileScope.ts';
import {
  assertPackagedNativeBundle,
  NATIVE_E2E_APP_BUNDLE_PATH,
  NATIVE_E2E_APP_EXECUTABLE_PATH,
  NATIVE_E2E_OWNED_EXECUTABLE_PATHS,
} from '../nativeE2EArtifact.ts';
import { terminateExactExecutableProcessSet } from '../nativeAppProcess.ts';

interface TauriEmbeddedCapabilities extends WebdriverIO.Capabilities {
  browserName: 'tauri';
  'tauri:options': {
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
      deviceName: process.env.CRYSTAL_MACOS_DEVICE ?? 'Local Mac',
      osVersion: process.env.CRYSTAL_MACOS_VERSION ?? 'managed',
      execution: 'local',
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
const capabilities = {
  browserName: 'tauri',
  'tauri:options': { application: NATIVE_E2E_APP_EXECUTABLE_PATH },
} satisfies TauriEmbeddedCapabilities;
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
      'tauri',
      {
        appArgs: ['-ApplePersistenceIgnoreState', 'YES'],
        captureBackendLogs: true,
        driverProvider: 'embedded',
      },
    ],
    [EmbeddedLocatorService, {}],
    [
      CrystalNativeRuntimeService,
      { applicationPath: NATIVE_E2E_APP_BUNDLE_PATH },
    ],
  ],
  capabilities: [capabilities],
  async onPrepare(): Promise<void> {
    assertPackagedNativeBundle();
    await terminateExactExecutableProcessSet(NATIVE_E2E_OWNED_EXECUTABLE_PATHS);
  },
  async onComplete(): Promise<void> {
    await terminateExactExecutableProcessSet(NATIVE_E2E_OWNED_EXECUTABLE_PATHS);
  },
};
