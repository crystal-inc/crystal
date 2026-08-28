import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  assertPackagedNativeBundle,
  E2E_WORKSPACE_DIGEST_PLIST_KEY,
  nativeE2EAppBundlePath,
  nativeE2EInfoPlist,
} from '../../config/nativeAppBundle.ts';
import { canonicalNativeBundleIdentifier } from '../../../scripts/native-bundle-identifier.ts';
import { nativeDevProfile } from '../../../scripts/native-dev-profile.ts';

const testProfile = () =>
  nativeDevProfile('/workspace', 'com.crystal.design', {
    realpath: (path) => path,
  });

function infoPlist(bundleId: string, workspaceDigest: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist><dict>',
    '<key>CFBundleIdentifier</key>',
    `<string>${bundleId}</string>`,
    `<key>${E2E_WORKSPACE_DIGEST_PLIST_KEY}</key>`,
    `<string>${workspaceDigest}</string>`,
    '</dict></plist>',
  ].join('');
}

test('reads the one native bundle identifier from the Tauri config', () => {
  assert.equal(
    canonicalNativeBundleIdentifier('/workspace', {
      readFile: () => JSON.stringify({ identifier: 'com.crystal.design' }),
    }),
    'com.crystal.design',
  );
});

test('rejects a packaged native bundle with a different identity', () => {
  const profile = testProfile();

  assert.throws(
    () =>
      assertPackagedNativeBundle('/workspace/Crystal.app', profile, {
        readFile: () =>
          infoPlist('com.crystal.old-build', profile.workspaceDigest),
      }),
    /rebuild with pnpm e2e:build:macos/,
  );
});

test('rejects a packaged native bundle from another worktree', () => {
  const profile = testProfile();

  assert.throws(
    () =>
      assertPackagedNativeBundle('/workspace/Crystal.app', profile, {
        readFile: () => infoPlist(profile.identifier, '000000000000'),
      }),
    /stale or belongs to another worktree/,
  );
});

test('accepts the configured identity and exact worktree marker', () => {
  const profile = testProfile();

  assert.doesNotThrow(() =>
    assertPackagedNativeBundle('/workspace/Crystal.app', profile, {
      readFile: () => infoPlist(profile.identifier, profile.workspaceDigest),
    }),
  );
});

test('generates the worktree marker as E2E-only Info.plist input', () => {
  const profile = testProfile();
  const plist = nativeE2EInfoPlist(profile);

  assert.match(
    plist,
    /<key>CFBundleIconName<\/key><string>CrystalIcon<\/string>/,
  );
  assert.match(plist, new RegExp(profile.workspaceDigest, 'u'));
});

test('places the signed E2E bundle outside file-provider workspaces', () => {
  const profile = testProfile();

  assert.equal(
    nativeE2EAppBundlePath(profile),
    join(
      tmpdir(),
      'crystal-e2e-app-bundles',
      profile.workspaceDigest,
      'Crystal.app',
    ),
  );
});
