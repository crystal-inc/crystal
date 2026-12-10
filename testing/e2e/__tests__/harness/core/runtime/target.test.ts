import assert from 'node:assert/strict';

import { E2E_TEST_TIMEOUT_MS } from '../../../../config/createWdioConfig.ts';

import { resolve } from 'node:path';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import {
  createWdioConfig,
  e2eRoot,
  repoRoot,
} from '../../../../config/createWdioConfig.ts';
import { createTargetExecutionPlan } from '../../../../config/executionPlan.ts';
import {
  e2eSpec,
  isSpecProfileEligible,
  resolveSpecSelection,
} from '../../../../config/suites.ts';
import {
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import {
  configureTarget,
  currentTarget,
  IOS_TARGET,
  MACOS_TARGET,
  requireWebAppArtifact,
  setActiveTarget,
  supportsCapability,
  WEB_TARGET,
  webAppArtifactPath,
  webAppBuildOutputPath,
  targetById,
  type E2ETarget,
} from '../../../../harness/core/runtime/target.ts';
import {
  testAutomationProfile,
  testExecution,
} from '../../../support/executionTestUtils.ts';
import { CrystalNativeRuntimeService } from '../../../../services/nativeRuntime/CrystalNativeRuntimeService.ts';
import { FontFixtureService } from '../../../../services/fontFixture/FontFixtureServer.ts';
import { FILE_OUTPUT_DIR } from '../../../../harness/core/files.ts';
import {
  MAC2_NATIVE_RUNTIME_PORT,
  mac2NativeRuntimeBaseUrl,
} from '../../../../services/nativeRuntime/directEval.ts';
import {
  NATIVE_E2E_APP_BUNDLE_PATH,
  NATIVE_E2E_PROFILE,
} from '../../../../config/nativeE2EArtifact.ts';

function artifactStat(kind: 'file' | 'directory') {
  return {
    isFile: () => kind === 'file',
    isDirectory: () => kind === 'directory',
  };
}

function fileSystemError(code: string): Error & { readonly code: string } {
  return Object.assign(new Error(`filesystem ${code}`), { code });
}

// This MUST stay the first test in the file: no target has been configured yet
// (importing the modules above does not register one), so currentTarget() is
// expected to reject. Any test that runs configureTarget()/setActiveTarget()
// before it would mask the failure.
test('currentTarget throws when no target has been configured', () => {
  assert.throws(
    () => currentTarget(),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /No active E2E target/);
      return true;
    },
  );
});

test('initial targets pin a coherent identity and semantic capabilities', () => {
  assert.deepEqual(WEB_TARGET, {
    id: 'web-chromium-wasm',
    host: 'web',
    os: 'web',
    renderer: 'wasm',
    supports: [
      'accessibility',
      'pointer',
      'keyboard',
      'scrollWheel',
      'canvasPan',
      'fileImport',
      'visualComparison',
      'webPageExecution',
      'sessionLifecycle',
      'failureEvidence',
    ],
  });
  assert.equal(MACOS_TARGET.renderer, 'metal');
  assert.equal(supportsCapability(MACOS_TARGET, 'macosShell'), true);
  assert.equal(supportsCapability(WEB_TARGET, 'macosShell'), false);
  assert.equal(targetById('macos-metal'), MACOS_TARGET);
  assert.equal(Object.isFrozen(WEB_TARGET), true);
  assert.equal(Object.isFrozen(WEB_TARGET.supports), true);
  assert.equal(Object.isFrozen(MACOS_TARGET), true);
});

test('the target union rejects contradictory platform identity at type-check time', () => {
  // @ts-expect-error An iOS target cannot carry Android/web identity fields.
  const impossible: E2ETarget = {
    id: 'ios-simulator',
    host: 'web',
    os: 'android',
    renderer: 'metal',
    supports: IOS_TARGET.supports,
  };
  assert.ok(impossible);
});

test('configureTarget registers the target and returns the same frozen object', () => {
  const configured = configureTarget(WEB_TARGET);

  assert.equal(configured, WEB_TARGET);
  assert.equal(currentTarget(), WEB_TARGET);
  assert.equal(Object.isFrozen(currentTarget()), true);
});

test('setActiveTarget makes currentTarget resolve that exact frozen target', () => {
  setActiveTarget(MACOS_TARGET);

  assert.equal(currentTarget(), MACOS_TARGET);
  assert.equal(Object.isFrozen(currentTarget()), true);
});

test('web build-output and entry-point paths have one canonical resolver', () => {
  assert.equal(webAppBuildOutputPath(), resolve(repoRoot, 'apps/web/dist'));
  assert.equal(
    webAppArtifactPath(),
    resolve(webAppBuildOutputPath(), 'index.html'),
  );
});

test('requireWebAppArtifact accepts a regular index.html file', () => {
  const expected = webAppArtifactPath();
  const probed: string[] = [];

  assert.equal(
    requireWebAppArtifact({
      stat: (candidate) => {
        probed.push(candidate);
        return artifactStat('file');
      },
    }),
    expected,
  );
  assert.deepEqual(probed, [expected]);
});

test('requireWebAppArtifact rejects a directory named index.html with an actionable kind error', () => {
  const expected = webAppArtifactPath();

  assert.throws(
    () =>
      requireWebAppArtifact({
        stat: () => artifactStat('directory'),
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(expected.replaceAll('.', '\\.')));
      assert.match(error.message, /regular file/);
      assert.match(error.message, /pnpm e2e:build:web/);
      return true;
    },
  );
});

test('requireWebAppArtifact translates only missing-path stat errors', () => {
  const expected = webAppArtifactPath();
  const denied = fileSystemError('EACCES');

  assert.throws(
    () =>
      requireWebAppArtifact({
        stat: () => {
          throw fileSystemError('ENOENT');
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, new RegExp(expected.replaceAll('.', '\\.')));
      assert.match(error.message, /not found/);
      assert.match(error.message, /pnpm e2e:build:web/);
      return true;
    },
  );
  assert.throws(
    () =>
      requireWebAppArtifact({
        stat: () => {
          throw denied;
        },
      }),
    (error: unknown) => error === denied,
  );
});

test('config and runtime share the same canonical frozen target', () => {
  const configTarget = configureTarget(MACOS_TARGET);

  assert.equal(configTarget, MACOS_TARGET);
  assert.equal(configTarget, currentTarget());
  assert.equal(Object.isFrozen(configTarget), true);
});

test('base WDIO config pins serial execution, artifacts, and renderer baselines', () => {
  const execution = testExecution(WEB_TARGET);
  const automationProfile = testAutomationProfile(WEB_TARGET);
  const editorSpecs = resolveSpecSelection(
    { kind: 'suites', names: ['editor'] },
    WEB_TARGET,
  );
  const expectedSpecs = createTargetExecutionPlan({
    target: WEB_TARGET,
    concreteSpecs: editorSpecs,
    profileSelection: {
      mode: 'forced',
      profile: automationProfile,
    },
  }).partitions[0]?.specs;
  const config = createWdioConfig(WEB_TARGET, automationProfile, execution);

  assert.equal(config.runner, 'local');
  assert.equal(config.framework, 'mocha');
  assert.equal(config.maxInstances, 1);
  assert.deepEqual(config.specs, expectedSpecs);
  assert.equal(config.waitforTimeout, 10_000);
  // `$` keeps answering the first match under WebdriverIO 10.
  assert.equal(config.strictSelectors, false);
  // Web inherits a per-test timeout floor above every harness wait
  // (READINESS_TIMEOUT_MS = 30s); native configs replace it with a higher one.
  assert.deepEqual(config.mochaOpts, {
    timeout: E2E_TEST_TIMEOUT_MS,
    failHookAffectedTests: false,
  });
  assert.equal(
    config.outputDir,
    resolve(e2eRoot, 'artifacts', execution.profile.key, execution.runId),
  );
  assert.deepEqual(config.reporters, [['spec', { realtimeReporting: true }]]);
  assert.deepEqual(config.services, [
    [FontFixtureService, {}],
    [
      'visual',
      {
        screenshotPath: resolve(
          e2eRoot,
          'artifacts',
          execution.profile.key,
          execution.runId,
          'visual',
        ),
        formatImageName: '{tag}',
        autoSaveBaseline: false,
      },
    ],
  ]);
});

test('base WDIO config pins the initial web application viewport before specs run', async () => {
  const application = {
    innerWidth: 1180,
    innerHeight: 760,
    devicePixelRatio: 2,
  };
  const requestedViewports: Array<{
    width: number;
    height: number;
    devicePixelRatio?: number;
  }> = [];
  _setGlobal(
    'browser',
    {
      async setViewport(viewport: {
        width: number;
        height: number;
        devicePixelRatio?: number;
      }) {
        requestedViewports.push(viewport);
      },
      async execute() {
        return JSON.stringify(application);
      },
    },
    false,
  );

  const config = createWdioConfig(
    WEB_TARGET,
    testAutomationProfile(WEB_TARGET),
    testExecution(WEB_TARGET),
  );
  assert.equal(typeof config.before, 'function');
  await (config.before as unknown as () => Promise<void>)();

  assert.deepEqual(requestedViewports, [
    {
      width: 1180,
      height: 760,
      devicePixelRatio: 2,
    },
  ]);
});

test('low-level WDIO config defaults to every profile-eligible selected spec', () => {
  const creationSpecs = resolveSpecSelection(
    { kind: 'suites', names: ['creation'] },
    MACOS_TARGET,
  ).filter((spec) =>
    isSpecProfileEligible(MACOS_TARGET, MACOS_MAC2_PROFILE, spec),
  );
  const config = createWdioConfig(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    testExecution(MACOS_TARGET, MACOS_MAC2_PROFILE),
  );
  const expectedSpecs = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: creationSpecs,
    profileSelection: {
      mode: 'forced',
      profile: MACOS_MAC2_PROFILE,
    },
  }).partitions[0]?.specs;

  assert.deepEqual(config.suites?.creation, expectedSpecs);
});

test('owned WDIO creation belongs to one resettable Embedded group', () => {
  const creationSpecs = resolveSpecSelection(
    { kind: 'suites', names: ['creation'] },
    MACOS_TARGET,
  );
  const config = createWdioConfig(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    'owned',
  );
  const expectedSpecs = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: creationSpecs,
    profileSelection: { mode: 'auto' },
  }).partitions.find(
    ({ profile }) => profile.id === MACOS_EMBEDDED_PROFILE.id,
  )?.specs;

  assert.deepEqual(config.suites?.creation, expectedSpecs);
  assert.equal(creationSpecs.length, 23);
});

test('owned WDIO smoke runs only Frame on Embedded', () => {
  const frameSpec = 'specs/editor/creation/create-frame.e2e.ts';
  const config = createWdioConfig(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    'owned',
  );

  assert.deepEqual(config.suites?.smoke, [[e2eSpec(frameSpec)]]);
});

test('owned WDIO creation assigns the text domain to Mac2 while smoke stays Embedded-only', () => {
  const creationSpecs = resolveSpecSelection(
    { kind: 'suites', names: ['creation'] },
    MACOS_TARGET,
  );
  const config = createWdioConfig(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    testExecution(MACOS_TARGET, MACOS_MAC2_PROFILE),
    'owned',
  );
  const expectedSpecs = createTargetExecutionPlan({
    target: MACOS_TARGET,
    concreteSpecs: creationSpecs,
    profileSelection: { mode: 'auto' },
  }).partitions.find(
    ({ profile }) => profile.id === MACOS_MAC2_PROFILE.id,
  )?.specs;

  assert.deepEqual(config.suites?.creation, expectedSpecs);
  assert.ok(
    (config.suites?.creation ?? [])
      .flat()
      .every((spec) => spec.includes('/creation/text/')),
  );
  assert.deepEqual(config.suites?.smoke, []);
});

test('owned Mac2 rejects an explicit spec assigned to Embedded before execution', () => {
  assert.throws(
    () =>
      createWdioConfig(
        MACOS_TARGET,
        MACOS_MAC2_PROFILE,
        testExecution(MACOS_TARGET, MACOS_MAC2_PROFILE),
        'owned',
        ['node', 'wdio', '--spec', 'specs/editor/creation/create-frame.e2e.ts'],
      ),
    /create-frame\.e2e\.ts.*not owned by automation profile "macos-mac2"/,
  );
});

test('eligible Mac2 rejects an explicit Embedded-only native-pointer spec', () => {
  assert.throws(
    () =>
      createWdioConfig(
        MACOS_TARGET,
        MACOS_MAC2_PROFILE,
        testExecution(MACOS_TARGET, MACOS_MAC2_PROFILE),
        'eligible',
        [
          'node',
          'wdio',
          '--spec',
          'specs/editor/creation/native-pointer.gate.e2e.ts',
        ],
      ),
    /native-pointer\.gate\.e2e\.ts.*unavailable.*"macos-mac2"/,
  );
});

test('owned Embedded accepts its explicit spec as the exact planned WDIO selection', () => {
  const spec = 'specs/editor/creation/create-frame.e2e.ts';
  const config = createWdioConfig(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
    'owned',
    ['node', 'wdio', '--spec', spec],
  );

  assert.deepEqual(config.specs, [[e2eSpec(spec)]]);
});

test('config rejects mixed explicit spec and suite routes before WDIO can concatenate them', () => {
  assert.throws(
    () =>
      createWdioConfig(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
        'owned',
        [
          'node',
          'wdio',
          '--spec',
          'specs/editor/creation/create-frame.e2e.ts',
          '--suite',
          'creation',
        ],
      ),
    /WDIO --spec cannot be combined with WDIO --suite/,
  );
});

test('explicit WDIO spec arguments cannot bypass config preflight', () => {
  const invalidArgv = [
    ['node', 'wdio', '--spec'],
    ['node', 'wdio', '--spec=specs/editor/creation/create-frame.e2e.ts'],
    [
      'node',
      'wdio',
      '--spec',
      'specs/editor/creation/create-frame.e2e.ts',
      '--spec',
      'specs/editor/creation/create-frame.e2e.ts',
    ],
    ['node', 'wdio', '--spec', '../package.json'],
  ] as const;

  for (const argv of invalidArgv) {
    assert.throws(() =>
      createWdioConfig(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
        'owned',
        argv,
      ),
    );
  }
});

test('owned explicit WDIO spec arrays cannot hide an unowned spec after an owned one', () => {
  assert.throws(
    () =>
      createWdioConfig(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        testExecution(MACOS_TARGET, MACOS_EMBEDDED_PROFILE),
        'owned',
        [
          'node',
          'wdio',
          '--spec',
          'specs/editor/creation/create-frame.e2e.ts',
          'specs/editor/handles.e2e.ts',
        ],
      ),
    /WDIO --spec requires exactly one path value/,
  );
});

test('eligible explicit WDIO spec arrays cannot hide an ineligible spec after an eligible one', () => {
  assert.throws(
    () =>
      createWdioConfig(
        MACOS_TARGET,
        MACOS_MAC2_PROFILE,
        testExecution(MACOS_TARGET, MACOS_MAC2_PROFILE),
        'eligible',
        [
          'node',
          'wdio',
          '--spec',
          'specs/editor/creation/create-frame.e2e.ts',
          'specs/editor/creation/native-pointer.gate.e2e.ts',
        ],
      ),
    /WDIO --spec requires exactly one path value/,
  );
});

test('web WDIO config enables baseline writes only for the explicit update flag', () => {
  process.argv.push('--update-visual-baseline');
  try {
    const execution = testExecution(WEB_TARGET);
    const config = createWdioConfig(
      WEB_TARGET,
      testAutomationProfile(WEB_TARGET),
      execution,
    );
    assert.deepEqual(config.services, [
      [FontFixtureService, {}],
      [
        'visual',
        {
          screenshotPath: resolve(
            e2eRoot,
            'artifacts',
            execution.profile.key,
            execution.runId,
            'visual',
          ),
          formatImageName: '{tag}',
          autoSaveBaseline: true,
        },
      ],
    ]);
  } finally {
    process.argv.splice(
      process.argv.lastIndexOf('--update-visual-baseline'),
      1,
    );
  }
});

test('native base WDIO config initializes the shared font fixture without the web visual service', () => {
  const config = createWdioConfig(
    MACOS_TARGET,
    testAutomationProfile(MACOS_TARGET),
    testExecution(MACOS_TARGET),
  );

  assert.deepEqual(config.services, [[FontFixtureService, {}]]);
});

test('web WDIO config binds the built app to a fixed Chromium window', async () => {
  const { config } = await import('../../../../config/targets/web.ts');

  // localhost, not 127.0.0.1: the server's origin policy admits `http:` only for hostname
  // `localhost` (see webServer.ts), so the E2E web origin follows suit.
  assert.equal(config.baseUrl, 'http://localhost:4173');
  const [serviceName, serviceOptions] = config.services?.at(2) as [
    string,
    { middleware?: readonly { mount: string; middleware: unknown }[] },
  ];
  const { middleware, ...staticOptions } = serviceOptions;
  assert.equal(serviceName, 'static-server');
  assert.deepEqual(staticOptions, {
    folders: [
      {
        mount: '/',
        path: webAppBuildOutputPath(),
      },
    ],
    port: 4173,
  });
  // Mailed links land on app addresses, so the server answers those with the app.
  assert.equal(middleware?.length, 1);
  assert.equal(middleware?.[0]?.mount, '/');
  assert.equal(typeof middleware?.[0]?.middleware, 'function');
  assert.deepEqual(config.capabilities, [
    {
      browserName: 'chrome',
      webSocketUrl: true,
      'goog:chromeOptions': {
        args: [
          '--window-size=1200,800',
          '--force-color-profile=srgb',
          ...(process.env.CRYSTAL_E2E_HEADLESS === '1'
            ? ['--headless=new']
            : []),
        ],
        prefs: {
          'download.default_directory': FILE_OUTPUT_DIR,
          'download.prompt_for_download': false,
        },
      },
    },
  ]);
});

test('macOS WDIO config binds Appium Mac2 to the signed worktree E2E artifact', async () => {
  const { config, execution } =
    await import('../../../../config/targets/macos.ts');

  assert.deepEqual(config.mochaOpts, {
    timeout: E2E_TEST_TIMEOUT_MS,
    failHookAffectedTests: false,
  });
  assert.deepEqual(config.services, [
    [FontFixtureService, {}],
    [
      'appium',
      {
        command: 'appium',
        logPath: resolve(
          e2eRoot,
          'artifacts',
          execution.profile.key,
          execution.runId,
          'appium',
        ),
      },
    ],
    [
      CrystalNativeRuntimeService,
      { directEval: { baseUrl: mac2NativeRuntimeBaseUrl() } },
    ],
  ]);
  assert.deepEqual(config.capabilities, [
    {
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
    },
  ]);
  // The packaged-app fail-fast is a run-time hook, not a module-load side
  // effect: importing the config for introspection never touches the filesystem.
  assert.equal(typeof config.onPrepare, 'function');
});

test('every target config defaults to a credential-free local session', async () => {
  const modules = [
    await import('../../../../config/targets/web.ts'),
    await import('../../../../config/targets/macos.ts'),
    await import('../../../../config/targets/ios.ts'),
    await import('../../../../config/targets/android.ts'),
  ];

  for (const module of modules) {
    assert.equal(module.session.execution, 'local');
    assert.equal(module.execution.profile.execution, 'local');
    assert.deepEqual(module.session.connection, {});
    assert.equal(Reflect.get(module.config, 'user'), undefined);
    assert.equal(Reflect.get(module.config, 'key'), undefined);
    assert.equal(Reflect.get(module.config, 'hostname'), undefined);
  }

  const iosModule = modules[2];
  assert.ok(iosModule);
  const iosCapability = iosModule.config.capabilities?.[0];
  assert.equal(
    Reflect.get(iosCapability ?? {}, 'appium:deviceName'),
    'iPad Pro 11-inch (M5)',
  );
});
