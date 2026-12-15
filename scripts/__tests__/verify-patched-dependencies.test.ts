import assert from 'node:assert/strict';
import test from 'node:test';

import { findStalePatches } from '../verify-patched-dependencies.ts';

const workspace = `patchedDependencies:
  "yjs@13.6.30": "patches/yjs@13.6.30.patch"
  "@extend-ai/react-docx@0.12.0": "patches/x.patch"
`;

function lockfile(...packages: string[]): string {
  return `---
lockfileVersion: '9.0'

packages:

  pnpm@12.26.0:
    resolution: {}

---
lockfileVersion: '9.0'

packages:

${packages.map((key) => `  ${key}:\n    resolution: {}\n`).join('\n')}
snapshots:
`;
}

test('passes when every patched package resolves to its patched version', () => {
  const lock = lockfile("'@extend-ai/react-docx@0.12.0'", 'yjs@13.6.30');
  assert.deepEqual(findStalePatches(workspace, lock), []);
});

test('reports a bumped package whose patch is keyed to the old version', () => {
  const lock = lockfile("'@extend-ai/react-docx@0.15.5'", 'yjs@13.6.33');
  assert.deepEqual(findStalePatches(workspace, lock), [
    'yjs@13.6.30: yjs resolves to 13.6.33, which the patch does not cover',
    '@extend-ai/react-docx@0.12.0: @extend-ai/react-docx resolves to 0.15.5, which the patch does not cover',
  ]);
});

test('reports a second, unpatched copy next to the patched one', () => {
  const lock = lockfile(
    "'@extend-ai/react-docx@0.12.0'",
    'yjs@13.6.30',
    'yjs@13.6.33',
  );
  assert.deepEqual(findStalePatches(workspace, lock), [
    'yjs@13.6.30: yjs resolves to 13.6.33, which the patch does not cover',
  ]);
});

test('reports a patch for a package that is no longer installed', () => {
  const lock = lockfile('yjs@13.6.30');
  assert.deepEqual(findStalePatches(workspace, lock), [
    '@extend-ai/react-docx@0.12.0: @extend-ai/react-docx is not installed',
  ]);
});
