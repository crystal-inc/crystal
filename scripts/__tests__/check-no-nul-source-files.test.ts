import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const checkerPath = join(testDirectory, '..', 'check-no-nul-source-files.sh');
const preCommitHookPath = join(
  testDirectory,
  '..',
  '..',
  '.githooks',
  'pre-commit',
);

function makeRepository(): string {
  const root = mkdtempSync(join(tmpdir(), 'no-nul-source-files-'));
  mkdirSync(join(root, '.githooks'));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'src'));
  copyFileSync(preCommitHookPath, join(root, '.githooks', 'pre-commit'));
  copyFileSync(
    checkerPath,
    join(root, 'scripts', 'check-no-nul-source-files.sh'),
  );
  chmodSync(join(root, 'scripts', 'check-no-nul-source-files.sh'), 0o755);
  execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}

test('rejects a tracked source fixture containing a NUL byte', () => {
  const root = makeRepository();
  writeFileSync(
    join(root, 'src', 'contains-nul.ts'),
    Buffer.from('const before = 1;\0const after = 2;\n'),
  );
  execFileSync('git', ['add', 'src/contains-nul.ts'], { cwd: root });

  const result = spawnSync('bash', ['.githooks/pre-commit'], {
    cwd: root,
    encoding: 'utf8',
  });

  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/src\/contains-nul\.ts: contains a NUL byte/);
});

test('allows NUL bytes in tracked non-source fixtures', () => {
  const root = makeRepository();
  writeFileSync(join(root, 'src', 'clean.ts'), 'export const clean = true;\n');
  writeFileSync(
    join(root, 'src', 'image.png'),
    Buffer.from([0x89, 0x50, 0x00]),
  );
  execFileSync('git', ['add', 'src/clean.ts', 'src/image.png'], { cwd: root });

  const result = spawnSync('bash', ['scripts/check-no-nul-source-files.sh'], {
    cwd: root,
    encoding: 'utf8',
  });

  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
});

test('allows an escaped NUL spelling in tracked source', () => {
  const root = makeRepository();
  writeFileSync(
    join(root, 'src', 'escaped-nul.ts'),
    "export const sentinel = '\\0hidden';\n",
  );
  execFileSync('git', ['add', 'src/escaped-nul.ts'], { cwd: root });

  const result = spawnSync('bash', ['.githooks/pre-commit'], {
    cwd: root,
    encoding: 'utf8',
  });

  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
});
