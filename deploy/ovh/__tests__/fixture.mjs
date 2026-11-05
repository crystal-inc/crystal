import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  cpSync,
  symlinkSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const owner = new URL('..', import.meta.url).pathname;
export function run(root, command, args = [], options = {}) {
  return spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
}
export function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'crystal-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function file(path, content = 'fixture') {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  function git(dir, args) {
    const result = run(dir, 'git', ['-c', 'core.hooksPath=/dev/null', ...args]);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  mkdirSync(join(root, 'deploy'), { recursive: true });
  cpSync(owner, join(root, 'deploy/ovh'), { recursive: true });
  const server = join(root, '.private/crystal-server');
  mkdirSync(server, { recursive: true });
  git(server, ['init', '-q']);
  git(server, ['config', 'user.email', 'fixture@crystal.test']);
  git(server, ['config', 'user.name', 'Fixture']);
  file(
    '.private/crystal-server/.gitignore',
    'apps/server/dist/\napps/server/src/assets/render-core-capture.js\n*.tsbuildinfo\n',
  );
  for (const path of [
    'src/platform/persistence/migrations/066_event.sql',
    'src/platform/persistence/migrations/067_trash.sql',
    'src/assets/icon.svg',
    'prompts/crystal/system.md',
    'scripts/migrate-resource-catalog.ts',
    'src/main/api.ts',
    'package.json',
  ])
    file('.private/crystal-server/apps/server/' + path);
  git(server, ['add', '.']);
  git(server, ['commit', '-qm', 'fixture backend']);
  const serverSha = git(server, ['rev-parse', 'HEAD']);
  git(root, ['init', '-q']);
  git(root, ['config', 'user.email', 'fixture@crystal.test']);
  git(root, ['config', 'user.name', 'Fixture']);
  file('.gitignore', 'packages/render-core/dist/\nout/\n');
  file('pnpm-lock.yaml');
  file('package.json', '{}');
  file('packages/render-core/package.json', '{}');
  mkdirSync(join(root, 'apps'), { recursive: true });
  symlinkSync(
    '../.private/crystal-server/apps/server',
    join(root, 'apps/server'),
  );
  git(root, [
    'add',
    'deploy',
    'apps',
    '.gitignore',
    'package.json',
    'pnpm-lock.yaml',
    'packages',
  ]);
  git(root, [
    'update-index',
    '--add',
    '--cacheinfo',
    `160000,${serverSha},.private/crystal-server`,
  ]);
  git(root, ['commit', '-qm', 'fixture public']);
  const bin = mkdtempSync(join(tmpdir(), 'crystal-tools-'));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(
    join(bin, 'pnpm'),
    `#!/bin/sh
set -eu
if [ "$*" = "--filter @repo/render-core ensure:wasm" ]; then
 mkdir -p packages/render-core/dist
 printf fresh-js > packages/render-core/dist/render_core.js
 printf fresh-wasm > packages/render-core/dist/render_core.wasm
elif [ "$*" = "server:build" ]; then
 mkdir -p apps/server/dist/main
 if [ -n "\${CRYSTAL_RELEASE_FIXTURE_TSC:-}" ]; then
  node "$CRYSTAL_RELEASE_FIXTURE_TSC" --project apps/server/tsconfig.build.json
 else
  printf fresh-api > apps/server/dist/main/api.js
 fi
 printf fresh-capture > apps/server/src/assets/render-core-capture.js
 cp -R apps/server/src/assets apps/server/dist/assets
 mkdir -p apps/server/dist/platform/persistence
 cp -R apps/server/src/platform/persistence/migrations apps/server/dist/platform/persistence/migrations
 mkdir -p apps/server/dist/prompts
 cp -R apps/server/prompts/crystal apps/server/dist/prompts/crystal
else exit 99
fi
`,
    { mode: 0o755 },
  );
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH };
  return {
    root,
    server,
    file,
    git,
    build: (extra = {}) =>
      run(root, process.execPath, ['deploy/ovh/build-release.mjs'], {
        env: { ...env, ...extra },
      }),
    pack: (extra = {}) =>
      run(root, 'bash', ['deploy/ovh/package-release.sh', 'out'], {
        env: { ...env, ...extra },
      }),
  };
}
