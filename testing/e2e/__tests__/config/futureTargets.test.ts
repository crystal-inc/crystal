import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import { _setGlobal } from '@wdio/globals';

import { wdioSuitesForTarget } from '../../config/suites.ts';
import { repoRoot } from '../../config/createWdioConfig.ts';
import {
  composeSessionConfig,
  remoteRunRequested,
  resolveRemoteSession,
} from '../../config/remoteProvider.ts';
import { clearActionTrace } from '../../harness/core/input/actionTrace.ts';
import { createInput } from '../../harness/core/input/input.ts';
import {
  ANDROID_TARGET,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  currentTarget,
  packagedAppPath,
  requirePackagedApp,
  setActiveTarget,
  supportsCapability,
  targetById,
} from '../../harness/core/runtime/target.ts';
import {
  ANDROID_APPIUM_PROFILE,
  IOS_APPIUM_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';

const BOUNDS = { x: 100, y: 200, width: 80, height: 40 } as const;

interface RecordedStep {
  readonly kind: 'move' | 'down' | 'up' | 'pause' | 'perform';
  readonly parameters?: Readonly<Record<string, unknown>>;
}

class RecordingTouchAction {
  readonly steps: RecordedStep[] = [];
  move(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: 'move', parameters });
    return this;
  }
  down(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: 'down', parameters });
    return this;
  }
  up(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: 'up', parameters });
    return this;
  }
  pause(duration: number): this {
    this.steps.push({ kind: 'pause', parameters: { duration } });
    return this;
  }
  async perform(): Promise<void> {
    this.steps.push({ kind: 'perform' });
  }
}

function installTouchBrowser(): {
  readonly actionCalls: Array<{
    readonly type: string;
    readonly options?: Readonly<Record<string, unknown>>;
  }>;
  readonly recorders: RecordingTouchAction[];
  readonly multiActions: RecordingTouchAction[][];
} {
  const actionCalls: Array<{
    readonly type: string;
    readonly options?: Readonly<Record<string, unknown>>;
  }> = [];
  const recorders: RecordingTouchAction[] = [];
  const multiActions: RecordingTouchAction[][] = [];

  _setGlobal(
    'browser',
    {
      action(type: string, options?: Readonly<Record<string, unknown>>) {
        actionCalls.push({ type, options });
        const recorder = new RecordingTouchAction();
        recorders.push(recorder);
        return recorder;
      },
      async actions(sources: RecordingTouchAction[]) {
        multiActions.push(sources);
      },
      async getElementRect() {
        return { x: 100, y: 200, width: 80, height: 40 };
      },
    },
    false,
  );

  return { actionCalls, recorders, multiActions };
}

// ── Step 1: target capability fields ─────────────────────────────────────────

test('ios/android targets pin coherent identities and independent input capabilities', () => {
  assert.deepEqual(IOS_TARGET, {
    id: 'ios-simulator',
    host: 'native',
    os: 'ios',
    renderer: 'metal',
    supports: [
      'accessibility',
      'pointer',
      'touch',
      'multiTouch',
      'canvasPan',
      'sessionLifecycle',
      'failureEvidence',
    ],
  });
  assert.deepEqual(ANDROID_TARGET, {
    id: 'android-emulator',
    host: 'native',
    os: 'android',
    renderer: 'skia-gl',
    supports: [
      'accessibility',
      'pointer',
      'touch',
      'multiTouch',
      'canvasPan',
      'sessionLifecycle',
      'failureEvidence',
    ],
  });
  assert.equal(supportsCapability(IOS_TARGET, 'touch'), true);
  assert.equal(supportsCapability(IOS_TARGET, 'multiTouch'), true);
  assert.equal(supportsCapability(IOS_TARGET, 'scrollWheel'), false);
  assert.equal(supportsCapability(IOS_TARGET, 'keyboard'), false);
  assert.equal(Object.isFrozen(IOS_TARGET), true);
  assert.equal(Object.isFrozen(IOS_TARGET.supports), true);
  assert.equal(Object.isFrozen(ANDROID_TARGET), true);
});

test('the new target ids are registered', () => {
  assert.equal(targetById('ios-simulator'), IOS_TARGET);
  assert.equal(targetById('android-emulator'), ANDROID_TARGET);
});

test('currentTarget resolves the new touch targets once configured', () => {
  setActiveTarget(IOS_TARGET);
  assert.equal(currentTarget(), IOS_TARGET);
  setActiveTarget(ANDROID_TARGET);
  assert.equal(currentTarget(), ANDROID_TARGET);
});

// ── Step 1: derived app path + fail-fast on absent binary ────────────────────

test('packagedAppPath derives the deterministic build-output path per mode', () => {
  // macOS (VERIFIED): the debug Tauri bundle location.
  assert.equal(
    packagedAppPath(MACOS_TARGET, { mode: 'debug' }),
    resolve(
      repoRoot,
      'apps/native/src-tauri/target/debug/bundle/macos/Crystal.app',
    ),
  );
  // Mode flows straight into the path.
  assert.match(
    packagedAppPath(MACOS_TARGET, { mode: 'release' }),
    /target\/release\/bundle\/macos\/Crystal\.app$/,
  );
  // iOS / android (UNVERIFIED placeholders) still resolve deterministically.
  assert.equal(
    packagedAppPath(IOS_TARGET, { mode: 'debug' }),
    resolve(
      repoRoot,
      'apps/native/src-tauri/gen/apple/build/Build/Products/Debug-iphonesimulator/crystal.app',
    ),
  );
  assert.match(
    packagedAppPath(IOS_TARGET, { mode: 'release' }),
    /Release-iphonesimulator\/crystal\.app$/,
  );
  assert.equal(
    packagedAppPath(ANDROID_TARGET, { mode: 'debug' }),
    resolve(
      repoRoot,
      'apps/native/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk',
    ),
  );
});

test('packagedAppPath rejects a target that has no packaged bundle (web)', () => {
  // Web is served as static dist and has no binary — asking for one is a
  // programmer error, not a runtime miss.
  assert.throws(
    () => packagedAppPath(WEB_TARGET, { mode: 'debug' }),
    /has no packaged application bundle/,
  );
});

test('requirePackagedApp fails fast naming the path and the build script when the binary is absent', () => {
  assert.throws(
    () =>
      requirePackagedApp(MACOS_TARGET, {
        mode: 'debug',
        stat: () => {
          throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Crystal\.app/);
      assert.match(error.message, /e2e:build:macos/);
      return true;
    },
  );
  // Each target names its own (future) build script.
  assert.throws(
    () =>
      requirePackagedApp(ANDROID_TARGET, {
        mode: 'debug',
        stat: () => {
          throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        },
      }),
    /e2e:build:android/,
  );
});

test('requirePackagedApp returns the resolved build-output path when the binary exists', () => {
  const probed: string[] = [];
  const path = requirePackagedApp(IOS_TARGET, {
    mode: 'debug',
    stat: (candidate) => {
      probed.push(candidate);
      return {
        isFile: () => false,
        isDirectory: () => true,
      };
    },
  });
  assert.equal(path, packagedAppPath(IOS_TARGET, { mode: 'debug' }));
  // The existence check probed exactly the derived path.
  assert.deepEqual(probed, [path]);
});

// ── Step 3: touch binding behind the shared gesture API ──────────────────────

test('createInput binds a touch target to touch pointer taps mirroring the mouse trace', async () => {
  clearActionTrace();
  const { actionCalls, recorders } = installTouchBrowser();
  const input = createInput(IOS_TARGET, IOS_APPIUM_PROFILE);

  await input.clickBounds(BOUNDS);

  assert.deepEqual(actionCalls, [
    { type: 'pointer', options: { parameters: { pointerType: 'touch' } } },
  ]);
  assert.deepEqual(recorders[0]?.steps, [
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 140, y: 220, duration: 120 },
    },
    { kind: 'down', parameters: { button: 0 } },
    { kind: 'up', parameters: { button: 0 } },
    { kind: 'perform' },
  ]);
});

test('createInput touch drag emits a touch pointer drag mirroring the mouse trace', async () => {
  clearActionTrace();
  const { actionCalls, recorders } = installTouchBrowser();
  const input = createInput(ANDROID_TARGET, ANDROID_APPIUM_PROFILE);

  await input.dragBoundsBy(BOUNDS, { x: 120, y: 80 });

  assert.deepEqual(actionCalls, [
    { type: 'pointer', options: { parameters: { pointerType: 'touch' } } },
  ]);
  assert.deepEqual(recorders[0]?.steps, [
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 140, y: 220, duration: 120 },
    },
    { kind: 'down', parameters: { button: 0 } },
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 260, y: 300, duration: 288 },
    },
    { kind: 'up', parameters: { button: 0 } },
    { kind: 'perform' },
  ]);
});

test('createInput touch pinch drives two synchronized touch fingers', async () => {
  const { actionCalls, recorders, multiActions } = installTouchBrowser();
  const input = createInput(IOS_TARGET, IOS_APPIUM_PROFILE);

  await input.pinch(BOUNDS); // center (140,220), scale 0.5 → endSpread 40

  assert.deepEqual(actionCalls, [
    {
      type: 'pointer',
      options: { id: 'crystal-touch', parameters: { pointerType: 'touch' } },
    },
    {
      type: 'pointer',
      options: { id: 'crystal-touch-2', parameters: { pointerType: 'touch' } },
    },
  ]);
  // Both fingers ran through one synchronized multi-action; neither performed alone.
  assert.equal(multiActions.length, 1);
  assert.equal(multiActions[0]?.length, 2);
  assert.deepEqual(recorders[0]?.steps, [
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 60, y: 220, duration: 2 },
    },
    { kind: 'down', parameters: { button: 0 } },
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 100, y: 220, duration: 300 },
    },
    { kind: 'up', parameters: { button: 0 } },
  ]);
  assert.deepEqual(recorders[1]?.steps, [
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 220, y: 220, duration: 2 },
    },
    { kind: 'down', parameters: { button: 0 } },
    {
      kind: 'move',
      parameters: { origin: 'viewport', x: 180, y: 220, duration: 300 },
    },
    { kind: 'up', parameters: { button: 0 } },
  ]);
});

// ── Config scaffold: touch targets resolve the shared suites ─────────────────

test('a touch target resolves only shared specs whose capabilities it supports', () => {
  const suites = wdioSuitesForTarget(IOS_TARGET, IOS_APPIUM_PROFILE);

  assert.ok(Array.isArray(suites.editor) && suites.editor.length > 0);
  assert.ok(Array.isArray(suites.creation) && suites.creation.length > 0);
  assert.ok(Array.isArray(suites.smoke) && suites.smoke.length > 0);
  assert.ok(Array.isArray(suites.full) && suites.full.length > 0);
  assert.deepEqual(Object.keys(suites), [
    'full',
    'editor',
    'components',
    'creation',
    'smoke',
    'tokens',
    'renderer',
    'auth',
    'teams',
    'product-access',
  ]);

  assert.deepEqual(
    Object.keys(wdioSuitesForTarget(ANDROID_TARGET, ANDROID_APPIUM_PROFILE)),
    [
      'full',
      'editor',
      'components',
      'creation',
      'smoke',
      'tokens',
      'renderer',
      'auth',
      'teams',
      'product-access',
    ],
  );
});

// ── Step 5: remote provider is session config only ───────────────────────────

test('no remote provider means local: resolveRemoteSession is null and free', () => {
  assert.equal(remoteRunRequested({}), false);
  assert.equal(resolveRemoteSession({}), null);
});

test('a requested remote run fails naming the exact missing credential', () => {
  assert.equal(
    remoteRunRequested({ CRYSTAL_REMOTE_PROVIDER: 'browserstack' }),
    true,
  );
  assert.throws(
    () => resolveRemoteSession({ CRYSTAL_REMOTE_PROVIDER: 'browserstack' }),
    /CRYSTAL_REMOTE_USER/,
  );
  assert.throws(
    () =>
      resolveRemoteSession({
        CRYSTAL_REMOTE_PROVIDER: 'browserstack',
        CRYSTAL_REMOTE_USER: 'u',
        CRYSTAL_REMOTE_KEY: 'k',
      }),
    /CRYSTAL_REMOTE_HOST/,
  );
});

test('a fully configured remote run maps into a WDIO session config', () => {
  const session = resolveRemoteSession({
    CRYSTAL_REMOTE_PROVIDER: 'browserstack',
    CRYSTAL_REMOTE_USER: 'user-1',
    CRYSTAL_REMOTE_KEY: 'secret-key',
    CRYSTAL_REMOTE_HOST: 'hub.example.com',
    CRYSTAL_REMOTE_TUNNEL: 'tunnel-7',
    CRYSTAL_REMOTE_BUILD: 'build-42',
    CRYSTAL_REMOTE_APP_REFERENCE: 'bs://uploaded-app',
  });

  assert.ok(session);
  assert.deepEqual(session.connection, {
    protocol: 'https',
    hostname: 'hub.example.com',
    port: 443,
    path: '/wd/hub',
    user: 'user-1',
    key: 'secret-key',
  });
  assert.equal(session.appReference, 'bs://uploaded-app');
  assert.deepEqual(session.capabilities, {
    'crystal:remoteOptions': {
      build: 'build-42',
      tunnelIdentifier: 'tunnel-7',
    },
  });
});

test('remote capabilities JSON is merged, and malformed JSON fails naming the var', () => {
  const session = resolveRemoteSession({
    CRYSTAL_REMOTE_PROVIDER: 'saucelabs',
    CRYSTAL_REMOTE_USER: 'u',
    CRYSTAL_REMOTE_KEY: 'k',
    CRYSTAL_REMOTE_HOST: 'ondemand.saucelabs.com',
    CRYSTAL_REMOTE_PORT: '80',
    CRYSTAL_REMOTE_PROTOCOL: 'http',
    CRYSTAL_REMOTE_CAPABILITIES: JSON.stringify({
      'sauce:options': { region: 'eu' },
    }),
  });
  assert.ok(session);
  assert.equal(session.connection.protocol, 'http');
  assert.equal(session.connection.port, 80);
  assert.deepEqual(session.capabilities, {
    'sauce:options': { region: 'eu' },
  });

  assert.throws(
    () =>
      resolveRemoteSession({
        CRYSTAL_REMOTE_PROVIDER: 'saucelabs',
        CRYSTAL_REMOTE_USER: 'u',
        CRYSTAL_REMOTE_KEY: 'k',
        CRYSTAL_REMOTE_HOST: 'h',
        CRYSTAL_REMOTE_CAPABILITIES: '{not-json',
      }),
    /CRYSTAL_REMOTE_CAPABILITIES/,
  );
});

test('local session composition keeps local services, app path, and prepare gate', () => {
  const onPrepare = () => {};
  const localService: [string, { command: string }] = [
    'appium',
    { command: 'appium' },
  ];
  const session = composeSessionConfig({
    remote: null,
    capabilities: {
      platformName: 'iOS',
      'appium:app': '/local/crystal.app',
    },
    localServices: [localService],
    localOnPrepare: onPrepare,
    appCapability: 'appium:app',
  });

  assert.equal(session.execution, 'local');
  assert.deepEqual(session.connection, {});
  assert.deepEqual(session.capabilities, [
    {
      platformName: 'iOS',
      'appium:app': '/local/crystal.app',
    },
  ]);
  assert.deepEqual(session.services, [localService]);
  assert.equal(session.onPrepare, onPrepare);
});

test('remote session replaces the local app, drops local Appium, and bypasses the local prepare gate', () => {
  const remote = resolveRemoteSession({
    CRYSTAL_REMOTE_PROVIDER: 'browserstack',
    CRYSTAL_REMOTE_USER: 'user-1',
    CRYSTAL_REMOTE_KEY: 'secret-key',
    CRYSTAL_REMOTE_HOST: 'hub.example.com',
    CRYSTAL_REMOTE_APP_REFERENCE: 'bs://uploaded-app',
    CRYSTAL_REMOTE_CAPABILITIES: JSON.stringify({
      'bstack:options': { projectName: 'crystal' },
    }),
  });
  assert.ok(remote);
  const session = composeSessionConfig({
    remote,
    capabilities: {
      platformName: 'iOS',
      'appium:app': '/local/crystal.app',
      'appium:deviceName': 'iPad Pro 11-inch (M5)',
    },
    localServices: [['appium', { command: 'appium' }]],
    localOnPrepare: () => {
      throw new Error('must not inspect the local app');
    },
    appCapability: 'appium:app',
  });

  assert.equal(session.execution, 'remote');
  assert.deepEqual(session.connection, remote.connection);
  assert.deepEqual(session.capabilities, [
    {
      platformName: 'iOS',
      'appium:app': 'bs://uploaded-app',
      'appium:deviceName': 'iPad Pro 11-inch (M5)',
      'bstack:options': { projectName: 'crystal' },
    },
  ]);
  assert.deepEqual(session.services, []);
  assert.equal(session.onPrepare, undefined);
});

test('a remote packaged-app target requires a server-visible app reference', () => {
  const remote = resolveRemoteSession({
    CRYSTAL_REMOTE_PROVIDER: 'grid',
    CRYSTAL_REMOTE_USER: 'u',
    CRYSTAL_REMOTE_KEY: 'k',
    CRYSTAL_REMOTE_HOST: 'grid.example.com',
  });
  assert.ok(remote);

  assert.throws(
    () =>
      composeSessionConfig({
        remote,
        capabilities: { 'appium:app': '/local/crystal.app' },
        appCapability: 'appium:app',
      }),
    /CRYSTAL_REMOTE_APP_REFERENCE.*grid/i,
  );
});

// ── Non-regression: the current-product targets are untouched ────────────────

test('the existing web/macOS targets share the current product taxonomy', () => {
  assert.deepEqual(WEB_TARGET, {
    id: 'web-chromium-wasm',
    host: 'web',
    os: 'web',
    renderer: 'wasm',
    supports: WEB_TARGET.supports,
  });
  assert.equal(supportsCapability(MACOS_TARGET, 'keyboard'), true);
  assert.equal(supportsCapability(MACOS_TARGET, 'scrollWheel'), true);
  assert.equal(MACOS_TARGET.renderer, 'metal');

  const web = wdioSuitesForTarget(WEB_TARGET, WEB_CHROMIUM_PROFILE);
  const macos = wdioSuitesForTarget(MACOS_TARGET, MACOS_MAC2_PROFILE);
  assert.deepEqual(Object.keys(web), [
    'full',
    'editor',
    'components',
    'creation',
    'smoke',
    'tokens',
    'renderer',
    'auth',
    'teams',
    'product-access',
  ]);
  assert.deepEqual(Object.keys(macos), [
    'full',
    'editor',
    'components',
    'creation',
    'smoke',
    'tokens',
    'renderer',
    'auth',
    'teams',
    'product-access',
  ]);
});
