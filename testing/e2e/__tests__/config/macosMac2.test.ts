import assert from 'node:assert/strict';
import test from 'node:test';

import {
  config,
  resolveMac2AppiumCommand,
} from '../../config/targets/macos.ts';
import {
  MAC2_NATIVE_RUNTIME_PORT,
  mac2NativeRuntimeBaseUrl,
} from '../../services/nativeRuntime/directEval.ts';

function singleCapability(): Readonly<Record<string, unknown>> {
  const capabilities = config.capabilities;
  assert.ok(Array.isArray(capabilities));
  assert.equal(capabilities.length, 1);
  const [capability] = capabilities;
  assert.notEqual(capability, undefined);
  return capability as Readonly<Record<string, unknown>>;
}

function isServiceTuple(value: unknown): value is readonly [unknown, unknown] {
  return Array.isArray(value) && value.length === 2;
}

test('Mac2 relaunches the worktree-profile app with one runtime side-channel port', () => {
  const capability = singleCapability();

  assert.equal(capability['appium:noReset'], false);
  assert.deepEqual(capability['appium:environment'], {
    TAURI_WEBDRIVER_PORT: String(MAC2_NATIVE_RUNTIME_PORT),
  });
  assert.deepEqual(capability['appium:arguments'], [
    '-ApplePersistenceIgnoreState',
    'YES',
  ]);
});

test('Mac2 owns packaged-app cleanup around its session', () => {
  assert.equal(typeof config.onPrepare, 'function');
  assert.equal(typeof config.onComplete, 'function');
});

test('Mac2 composes Appium with one direct-eval native E2E runtime service', () => {
  const services = config.services ?? [];
  const nativeRuntime = services.find((service) => {
    if (!isServiceTuple(service)) return false;
    const [implementation] = service;
    return (
      typeof implementation === 'function' &&
      implementation.name === 'CrystalNativeRuntimeService'
    );
  });

  assert.notEqual(nativeRuntime, undefined);
  if (!isServiceTuple(nativeRuntime)) {
    throw new Error('Missing native E2E runtime service tuple');
  }
  assert.deepEqual(nativeRuntime[1], {
    directEval: { baseUrl: mac2NativeRuntimeBaseUrl() },
  });
  assert.equal(
    services.some(
      (service) => Array.isArray(service) && service[0] === 'appium',
    ),
    true,
  );
});

test('Mac2 preserves its PATH default and accepts only an explicit absolute Appium runtime override', () => {
  assert.equal(resolveMac2AppiumCommand({}), 'appium');
  assert.equal(
    resolveMac2AppiumCommand({
      CRYSTAL_E2E_APPIUM_COMMAND: '/tmp/task19-native-runtime/bin/appium',
    }),
    '/tmp/task19-native-runtime/bin/appium',
  );
  for (const value of ['', 'appium-custom', './bin/appium'])
    assert.throws(
      () => resolveMac2AppiumCommand({ CRYSTAL_E2E_APPIUM_COMMAND: value }),
      /absolute/,
    );
});
