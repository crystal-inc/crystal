import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  NATIVE_E2E_APP_BUNDLE_PATH,
  NATIVE_E2E_APP_EXECUTABLE_PATH,
} from '../../config/nativeE2EArtifact.ts';

test('native E2E artifact owns the packaged executable path', () => {
  assert.equal(
    NATIVE_E2E_APP_EXECUTABLE_PATH,
    resolve(NATIVE_E2E_APP_BUNDLE_PATH, 'Contents', 'MacOS', 'Crystal'),
  );
});
