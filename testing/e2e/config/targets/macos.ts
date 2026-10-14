import { isAbsolute } from 'node:path';
import {
  teamsBrowserServices,
  assertTeamsBrowserServer,
} from '../teamsBrowserServer.ts';
import type { AppiumServiceConfig } from '@wdio/appium-service';

import {
  configureTarget,
  MACOS_TARGET,
} from '../../harness/core/runtime/target.ts';
import { configureExecution } from '../../harness/core/runtime/execution.ts';
import {
  configureAutomationProfile,
  MACOS_MAC2_PROFILE,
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
import { parseProfileScope } from '../profileScope.ts';
import { CrystalNativeRuntimeService } from '../../services/nativeRuntime/CrystalNativeRuntimeService.ts';
import {
  MAC2_NATIVE_RUNTIME_PORT,
  mac2NativeRuntimeBaseUrl,
} from '../../services/nativeRuntime/directEval.ts';
import {
  assertPackagedNativeBundle,
  NATIVE_E2E_APP_BUNDLE_PATH,
  NATIVE_E2E_OWNED_EXECUTABLE_PATHS,
  NATIVE_E2E_PROFILE,
} from '../nativeE2EArtifact.ts';
import { terminateExactExecutableProcessSet } from '../nativeAppProcess.ts';
import {
  nativeAccountLifecycle,
  nativeSessionWorkerHooks,
} from '../nativeSession.ts';

interface Mac2Capabilities extends WebdriverIO.Capabilities {
  'appium:appPath': string;
  'appium:automationName': 'Mac2';
  'appium:bundleId': string;
  'appium:noReset': boolean;
  'appium:showServerLogs': boolean;
  'appium:arguments': readonly string[];
  'appium:environment': {
    readonly TAURI_WEBDRIVER_PORT: string;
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
    'Remote macos-mac2 execution is unavailable because the native E2E runtime side-channel is loopback-only; configure an explicit remote side-channel before enabling this profile',
  );
}
export const execution = configureExecution(
  createExecutionContext(
    createTargetExecutionProfile(target, automationProfile, {
      deviceName: process.env.CRYSTAL_MACOS_DEVICE ?? 'Local Mac',
      osVersion: process.env.CRYSTAL_MACOS_VERSION ?? 'managed',
      execution: remote === null ? 'local' : 'remote',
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
export function resolveMac2AppiumCommand(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const command = env.CRYSTAL_E2E_APPIUM_COMMAND;
  if (command === undefined) return 'appium';
  if (!isAbsolute(command))
    throw new Error(
      'CRYSTAL_E2E_APPIUM_COMMAND must be an absolute executable path',
    );
  return command;
}
const appiumServiceConfig = {
  command: resolveMac2AppiumCommand(),
  logPath: artifactPath(execution, 'appium'),
} satisfies AppiumServiceConfig;
const capabilities = {
  platformName: 'Mac',
  'appium:automationName': 'Mac2',
  'appium:bundleId': NATIVE_E2E_PROFILE.identifier,
  'appium:appPath': NATIVE_E2E_APP_BUNDLE_PATH,
  'appium:noReset': false,
  'appium:showServerLogs': true,
  'appium:arguments': ['-ApplePersistenceIgnoreState', 'YES'],
  'appium:environment': {
    TAURI_WEBDRIVER_PORT: String(MAC2_NATIVE_RUNTIME_PORT),
  },
} satisfies Mac2Capabilities;
export const session = composeSessionConfig({
  remote,
  capabilities,
  localServices: [['appium', appiumServiceConfig]],
  localOnPrepare: async () => {
    assertPackagedNativeBundle();
    await terminateExactExecutableProcessSet(NATIVE_E2E_OWNED_EXECUTABLE_PATHS);
  },
  appCapability: 'appium:appPath',
});

const initializeWorker = baseConfig.before;
if (typeof initializeWorker !== 'function') {
  throw new Error(
    'The shared WDIO config must initialize each worker with one before hook',
  );
}
const nativeAccount = nativeAccountLifecycle();
const nativeSession = nativeSessionWorkerHooks(target);

export const config: WebdriverIO.Config = {
  ...baseConfig,
  ...session.connection,
  async onPrepare(launcherConfig): Promise<void> {
    await assertTeamsBrowserServer(launcherConfig.specs ?? []);
    await session.onPrepare?.();
    await nativeAccount.prepare(launcherConfig.specs ?? []);
  },
  async onComplete(): Promise<void> {
    try {
      await terminateExactExecutableProcessSet(
        NATIVE_E2E_OWNED_EXECUTABLE_PATHS,
      );
    } finally {
      await nativeAccount.complete();
    }
  },
  async before(capabilities, specs, browser): Promise<void> {
    await initializeWorker(capabilities, specs, browser);
    nativeSession.rememberSpecs(specs);
  },
  async beforeSuite(): Promise<void> {
    await nativeSession.ensureSignedIn();
  },
  async after(): Promise<void> {
    await nativeSession.signOut();
  },
  mochaOpts: { timeout: E2E_TEST_TIMEOUT_MS },
  services: [
    ...teamsBrowserServices(baseConfig.specs ?? []),
    ...(baseConfig.services ?? []),
    ...session.services,
    [
      CrystalNativeRuntimeService,
      { directEval: { baseUrl: mac2NativeRuntimeBaseUrl() } },
    ],
  ],
  capabilities: session.capabilities,
};
