import { nativeBackgroundMode } from '../nativeBackground.ts';
import {
  teamsBrowserServices,
  assertTeamsBrowserServer,
} from '../teamsBrowserServer.ts';
import {
  configureTarget,
  MACOS_TARGET,
} from '../../harness/core/runtime/target.ts';
import { configureExecution } from '../../harness/core/runtime/execution.ts';
import {
  configureAutomationProfile,
  MACOS_EMBEDDED_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';
import { createWdioConfig, E2E_MOCHA_OPTS } from '../createWdioConfig.ts';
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
import {
  nativeAccountLifecycle,
  nativeSessionWorkerHooks,
} from '../nativeSession.ts';

interface TauriEmbeddedCapabilities extends WebdriverIO.Capabilities {
  browserName: 'tauri';
  'tauri:options': {
    application: string;
  };
}

const target = configureTarget(MACOS_TARGET);
const { background, volatileSession } = nativeBackgroundMode();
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
const initializeWorker = baseConfig.before;
if (typeof initializeWorker !== 'function') {
  throw new Error(
    'The shared WDIO config must initialize each worker with one before hook',
  );
}
const nativeAccount = nativeAccountLifecycle({ volatileSession });
const nativeSession = nativeSessionWorkerHooks(target);

export const config: WebdriverIO.Config = {
  ...baseConfig,
  maxInstances: 1,
  connectionRetryCount: 0,
  specFileRetries: 0,
  // A creation spec intentionally runs its full matrix in one independently
  // reported `it`. Native WebKit commands are slower than Chromium, so keep the
  // test-level ceiling above that matrix while individual harness waits retain
  // the shared 10s failure budget.
  mochaOpts: { ...E2E_MOCHA_OPTS, retries: 0 },
  services: [
    ...teamsBrowserServices(baseConfig.specs ?? []),
    [
      'tauri',
      {
        appArgs: ['-ApplePersistenceIgnoreState', 'YES'],
        // Embedded events stay inside Crystal. Mac2 drives the system UI and
        // deliberately keeps its foreground launch contract.
        env: {
          CRYSTAL_E2E_BACKGROUND: background ? '1' : '0',
          CRYSTAL_E2E_VOLATILE_SESSION: volatileSession ? '1' : '0',
        },
        captureBackendLogs: true,
        driverProvider: 'embedded',
      },
    ],
    [EmbeddedLocatorService, {}],
    [
      CrystalNativeRuntimeService,
      // Supplying applicationPath explicitly activates the app via open -a.
      background ? {} : { applicationPath: NATIVE_E2E_APP_BUNDLE_PATH },
    ],
  ],
  capabilities: [capabilities],
  async onPrepare(launcherConfig): Promise<void> {
    assertPackagedNativeBundle();
    await assertTeamsBrowserServer(launcherConfig.specs ?? []);
    await terminateExactExecutableProcessSet(NATIVE_E2E_OWNED_EXECUTABLE_PATHS);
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
};
