import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  CRY205_PACKAGED_PROFILE,
  cry205PackagedAppPath,
} from '../config/cry205PackagedProfile.ts';
import { repoRoot } from '../config/paths.ts';

test('CRY-205 packaged proof owns one exact application identity and three isolated ports', () => {
  assert.deepEqual(CRY205_PACKAGED_PROFILE, {
    productName: 'Crystal CRY-205 5205',
    bundleId: 'com.crystal.design.cry205',
    apiPort: 5205,
    runtimePort: 5206,
    appiumPort: 5207,
  });
  assert.equal(
    cry205PackagedAppPath(),
    resolve(
      repoRoot,
      'apps/native/src-tauri/target/debug/bundle/macos/Crystal CRY-205 5205.app',
    ),
  );
  assert.equal(
    new Set([
      CRY205_PACKAGED_PROFILE.apiPort,
      CRY205_PACKAGED_PROFILE.runtimePort,
      CRY205_PACKAGED_PROFILE.appiumPort,
    ]).size,
    3,
  );
});

test('CRY-205 Tauri overlay matches the executable proof identity and enables only E2E capabilities', () => {
  const overlay = JSON.parse(
    readFileSync(
      resolve(
        repoRoot,
        'apps/native/src-tauri/tauri.cry205.conf.json',
      ),
      'utf8',
    ),
  ) as {
    productName: string;
    identifier: string;
    app: { windows: readonly { title: string }[] };
    build?: { devUrl?: unknown };
  };

  assert.equal(overlay.productName, CRY205_PACKAGED_PROFILE.productName);
  assert.equal(overlay.identifier, CRY205_PACKAGED_PROFILE.bundleId);
  assert.equal(
    overlay.app.windows[0]?.title,
    CRY205_PACKAGED_PROFILE.productName,
  );
  assert.equal(overlay.build?.devUrl, undefined);
});
