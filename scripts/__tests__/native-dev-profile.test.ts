import assert from 'node:assert/strict';
import test from 'node:test';

import {
  nativeDevProfile,
  nativeDevProfileFromConfig,
} from '../native-dev-profile.ts';
import { nativeWorktreeIdentity } from '../native-worktree-identity.ts';

const canonicalPath = (): string => '/canonical/worktree';

test('canonicalizes one worktree into a stable native identity', () => {
  const identity = nativeWorktreeIdentity('/symlink/worktree', {
    realpath: canonicalPath,
  });

  assert.deepEqual(identity, {
    normalizedRoot: '/canonical/worktree',
    workspaceDigest: '898c3b4ab794',
    workspaceSlug: 'worktree',
  });
});

test('derives distinct native dev identifiers for distinct worktrees', () => {
  const first = nativeDevProfile('/workspace/feature-a', 'com.crystal.design', {
    realpath: (path) => path,
  });
  const second = nativeDevProfile(
    '/workspace/feature-b',
    'com.crystal.design',
    { realpath: (path) => path },
  );

  assert.match(first.identifier, /^com\.crystal\.design\.dev\.w[a-f0-9]{12}$/u);
  assert.notEqual(first.identifier, second.identifier);
});

test('returns an identifier-only Tauri overlay', () => {
  const profile = nativeDevProfile('/symlink/worktree', 'com.crystal.design', {
    realpath: canonicalPath,
  });

  assert.deepEqual(profile, {
    workspaceDigest: '898c3b4ab794',
    identifier: 'com.crystal.design.dev.w898c3b4ab794',
    configOverlay: {
      identifier: 'com.crystal.design.dev.w898c3b4ab794',
    },
  });
});

test('rejects an invalid canonical native identifier', () => {
  assert.throws(
    () =>
      nativeDevProfile('/workspace/feature-a', 'crystal', {
        realpath: (path) => path,
      }),
    /valid canonical bundle identifier/u,
  );
});

test('reads the canonical config and returns a serialized dev-only overlay', () => {
  const reads: string[] = [];
  const profile = nativeDevProfileFromConfig('/workspace/crystal', {
    realpath: canonicalPath,
    readFile: (path) => {
      reads.push(path);
      return JSON.stringify({
        identifier: 'com.crystal.design',
        build: { devUrl: 'http://127.0.0.1:5172' },
      });
    },
  });

  assert.deepEqual(reads, [
    '/workspace/crystal/apps/native/src-tauri/tauri.conf.json',
  ]);
  assert.equal(
    JSON.stringify(profile.configOverlay),
    '{"identifier":"com.crystal.design.dev.w898c3b4ab794"}',
  );
});
