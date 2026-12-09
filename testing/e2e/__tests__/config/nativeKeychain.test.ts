import assert from 'node:assert/strict';
import test from 'node:test';

import {
  forgetNativeRefreshToken,
  NATIVE_REFRESH_TOKEN_ACCOUNT,
  nativeRefreshTokenExists,
  type SecurityCommand,
} from '../../config/nativeKeychain.ts';

const SERVICE = 'com.crystal.design.dev.wtest';

function fakeSecurity(exitCode: number, stderr = '') {
  const calls: string[][] = [];
  const run: SecurityCommand = async (args) => {
    calls.push([...args]);
    return { exitCode, stderr };
  };
  return { run, calls };
}

test('the account name is the one the credentials plugin writes', () => {
  // apps/native/src-tauri/plugins/tauri-plugin-crystal-credentials/src/keychain.rs
  assert.equal(NATIVE_REFRESH_TOKEN_ACCOUNT, 'refresh-token');
});

test("forgetting deletes exactly the app identifier's refresh-token entry", async () => {
  const security = fakeSecurity(0);
  assert.equal(
    await forgetNativeRefreshToken(SERVICE, security.run),
    'removed',
  );
  assert.deepEqual(security.calls, [
    ['delete-generic-password', '-s', SERVICE, '-a', 'refresh-token'],
  ]);
});

test('forgetting an entry that is not there is not a failure', async () => {
  // 44 is errSecItemNotFound: a clean Keychain is the state we want.
  const security = fakeSecurity(
    44,
    'The specified item could not be found in the keychain.',
  );
  assert.equal(await forgetNativeRefreshToken(SERVICE, security.run), 'absent');
});

test('any other security failure is reported, never taken for a clean Keychain', async () => {
  const security = fakeSecurity(51, 'User interaction is not allowed.');
  await assert.rejects(
    forgetNativeRefreshToken(SERVICE, security.run),
    /com\.crystal\.design\.dev\.wtest.*User interaction is not allowed/s,
  );
});

test('an entry exists exactly when security finds it', async () => {
  assert.equal(
    await nativeRefreshTokenExists(SERVICE, fakeSecurity(0).run),
    true,
  );
  assert.equal(
    await nativeRefreshTokenExists(SERVICE, fakeSecurity(44).run),
    false,
  );
  const lookup = fakeSecurity(0);
  await nativeRefreshTokenExists(SERVICE, lookup.run);
  // Attributes only: without -w the secret itself is never read.
  assert.deepEqual(lookup.calls, [
    ['find-generic-password', '-s', SERVICE, '-a', 'refresh-token'],
  ]);
  await assert.rejects(nativeRefreshTokenExists(SERVICE, fakeSecurity(51).run));
});

test('an empty service name is refused before anything is deleted', async () => {
  const security = fakeSecurity(0);
  await assert.rejects(forgetNativeRefreshToken('', security.run), /service/);
  assert.deepEqual(security.calls, []);
});
