import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import test from 'node:test';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const checkerPath = join(testDirectory, '..', 'check-platform-boundaries.mjs');
const fixturesDirectory = join(testDirectory, 'fixtures', 'check-platform-boundaries');

function runFixture(name) {
  try {
    return {
      status: 0,
      output: execFileSync(process.execPath, [checkerPath], {
        cwd: join(fixturesDirectory, name),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    };
  } catch (error) {
    return {
      status: error.status,
      output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
    };
  }
}

test('accepts native Tauri ownership and every documented platform suffix', () => {
  const result = runFixture('valid');

  assert.equal(result.status, 0);
  assert.equal(result.output, '');
});

test('rejects Tauri imports and dependencies outside apps/native', () => {
  const result = runFixture('tauri-leaks');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'apps/web/package.json:4 Tauri dependency "@tauri-apps/api" is only allowed in apps/native',
    'packages/client/product/src/leak.ts:1 Tauri import "@tauri-apps/api/core" is only allowed in apps/native',
  ]);
});

test('rejects package source imports from deployable apps', () => {
  const result = runFixture('app-imports');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/shared/src/bare.ts:1 Package source must not import deployable app "web"',
    'packages/shared/src/relative.ts:1 Package source must not import deployable app "../../../apps/web/src/entry"',
  ]);
});

test('rejects undocumented platform suffixes and platform detector tokens', () => {
  const result = runFixture('platform-policy');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/product/src/also.desktop.web.ts:1 Undocumented platform suffix ".desktop.web"',
    'packages/client/product/src/detect.ts:1 Runtime platform detector "isTauri" is not allowed',
    'packages/client/product/src/view.desktop.ts:1 Undocumented platform suffix ".desktop"',
    'packages/client/product/src/view.tauri.visionos.ts:1 Undocumented platform suffix ".tauri.visionos"',
  ]);
});

test('rejects manifests in organizational grouping directories and ignores generated outputs', () => {
  const result = runFixture('grouping-and-ignored');

  assert.equal(result.status, 1);
  assert.deepEqual(result.output.trim().split('\n'), [
    'packages/client/package.json:1 Organizational grouping directory packages/client must not contain package.json',
  ]);
});
