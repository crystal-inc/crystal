import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertPackagedNativeBundleIsolation,
  assertNativeAppIsolation,
  nativeAppIsolation,
  nativeE2ETauriConfig,
  NORMAL_CRYSTAL_BUNDLE_ID,
} from '../../config/nativeAppIsolation.ts';

function infoPlist(bundleId: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist><dict>',
    '<key>CFBundleIdentifier</key>',
    `<string>${bundleId}</string>`,
    '</dict></plist>',
  ].join('');
}

test('derives one private native identity and app-data root per worktree', () => {
  const first = nativeAppIsolation('/workspace/.worktrees/feature-a');
  const same = nativeAppIsolation('/workspace/.worktrees/feature-a');
  const other = nativeAppIsolation('/workspace/.worktrees/feature-b');

  assert.deepEqual(first, same);
  assert.notEqual(first.bundleId, NORMAL_CRYSTAL_BUNDLE_ID);
  assert.notEqual(first.bundleId, other.bundleId);
  assert.notEqual(first.appDataPath, other.appDataPath);
  assert.match(first.bundleId, /^com\.crystal\.e2e\.feature-a\.[a-f0-9]{12}$/);
  assert.equal(
    first.appDataPath,
    join(tmpdir(), 'crystal-e2e-app-data', 'feature-a', first.workspaceDigest),
  );
});

test('rejects the normal bundle identity and non-private application data', () => {
  assert.throws(
    () =>
      assertNativeAppIsolation({
        bundleId: NORMAL_CRYSTAL_BUNDLE_ID,
        appDataPath: join(tmpdir(), 'crystal-e2e-app-data', 'bad'),
        workspaceDigest: '000000000000',
      }),
    /normal Crystal bundle identity/,
  );
  assert.throws(
    () =>
      assertNativeAppIsolation({
        bundleId: 'com.crystal.e2e.test.000000000000',
        appDataPath: '/Users/test/Library/Application Support/Crystal',
        workspaceDigest: '000000000000',
      }),
    /temporary Crystal E2E root/,
  );
});

test('rejects a bundle and application-data pair from different worktrees', () => {
  assert.throws(
    () =>
      assertNativeAppIsolation({
        bundleId: 'com.crystal.e2e.feature-a.000000000000',
        appDataPath: join(
          tmpdir(),
          'crystal-e2e-app-data',
          'feature-b',
          '000000000000',
        ),
        workspaceDigest: '000000000000',
      }),
    /same worktree identity/,
  );
});

test('overrides a normal Tauri identifier with the validated private identity', () => {
  const isolation = nativeAppIsolation('/workspace/.worktrees/feature-a');

  assert.deepEqual(
    nativeE2ETauriConfig(
      {
        identifier: NORMAL_CRYSTAL_BUNDLE_ID,
        app: { withGlobalTauri: true },
      },
      isolation,
    ),
    {
      identifier: isolation.bundleId,
      app: { withGlobalTauri: true },
    },
  );
});

test('rejects stale normal and other-worktree native bundles before launch', () => {
  const isolation = nativeAppIsolation('/workspace/.worktrees/feature-a');
  const appBundle = '/workspace/Crystal.app';

  for (const staleBundleId of [
    NORMAL_CRYSTAL_BUNDLE_ID,
    nativeAppIsolation('/workspace/.worktrees/feature-b').bundleId,
  ]) {
    assert.throws(
      () =>
        assertPackagedNativeBundleIsolation(appBundle, isolation, {
          readFile: () => infoPlist(staleBundleId),
        }),
      /rebuild with pnpm e2e:build:macos/,
    );
  }
});

test('accepts only a packaged native bundle built for this exact worktree', () => {
  const isolation = nativeAppIsolation('/workspace/.worktrees/feature-a');

  assert.doesNotThrow(() =>
    assertPackagedNativeBundleIsolation('/workspace/Crystal.app', isolation, {
      readFile: () => infoPlist(isolation.bundleId),
    }),
  );
});
