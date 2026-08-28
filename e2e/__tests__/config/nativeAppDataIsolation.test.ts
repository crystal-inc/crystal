import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  assertNativeAppDataIsolation,
  nativeAppDataIsolation,
} from '../../config/nativeAppDataIsolation.ts';

const lexicalPath = (path: string): string => path;

test('derives one private app-data root per worktree', () => {
  const first = nativeAppDataIsolation('/workspace/.worktrees/feature-a', {
    realpath: lexicalPath,
  });
  const same = nativeAppDataIsolation('/workspace/.worktrees/feature-a', {
    realpath: lexicalPath,
  });
  const other = nativeAppDataIsolation('/workspace/.worktrees/feature-b', {
    realpath: lexicalPath,
  });

  assert.deepEqual(first, same);
  assert.notEqual(first.appDataPath, other.appDataPath);
  assert.equal(
    first.appDataPath,
    join(tmpdir(), 'crystal-e2e-app-data', 'feature-a', first.workspaceDigest),
  );
});

test('rejects non-private application data', () => {
  assert.throws(
    () =>
      assertNativeAppDataIsolation({
        appDataPath: '/Users/test/Library/Application Support/Crystal',
        workspaceDigest: '000000000000',
      }),
    /temporary Crystal E2E root/,
  );
});

test('rejects application data from a different worktree', () => {
  assert.throws(
    () =>
      assertNativeAppDataIsolation({
        appDataPath: join(
          tmpdir(),
          'crystal-e2e-app-data',
          'feature-b',
          '111111111111',
        ),
        workspaceDigest: '000000000000',
      }),
    /same worktree identity/,
  );
});
