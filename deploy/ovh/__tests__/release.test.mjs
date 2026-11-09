import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readFileSync,
  rmSync,
  existsSync,
  mkdtempSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fixture, run } from './fixture.mjs';
test('deployment workflow packages provenance after the full incremental server typecheck', (t) => {
  const f = fixture(t);
  f.file('apps/server/src/main/api.ts', "export const api = 'fixture';\n");
  f.file(
    'apps/server/scripts/migrate-resource-catalog.ts',
    "export const migration = 'fixture';\n",
  );
  f.file('apps/server/__tests__/api.test.ts', 'export const checked = true;\n');
  f.file(
    'apps/server/tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        incremental: true,
        rootDir: '.',
        outDir: 'dist',
        target: 'ES2022',
        module: 'ESNext',
        types: [],
      },
      include: ['src', '__tests__', 'scripts'],
    }),
  );
  f.file(
    'apps/server/tsconfig.build.json',
    JSON.stringify({
      extends: './tsconfig.json',
      compilerOptions: { rootDir: 'src' },
      include: ['src'],
    }),
  );
  f.git(f.server, ['add', '.']);
  f.git(f.server, ['commit', '-qm', 'full incremental typecheck fixture']);
  const serverSha = f.git(f.server, ['rev-parse', 'HEAD']);
  f.git(f.root, [
    'update-index',
    '--cacheinfo',
    `160000,${serverSha},.private/crystal-server`,
  ]);
  f.git(f.root, ['commit', '-qm', 'pin full typecheck fixture']);
  const tsc = createRequire(
    new URL('../../../apps/server/package.json', import.meta.url),
  ).resolve('typescript/lib/tsc.js');
  const steps = {
    'Controlled fresh release build and provenance': () =>
      f.build({ CRYSTAL_RELEASE_FIXTURE_TSC: tsc }),
    'Typecheck the server': () => {
      const result = run(join(f.root, 'apps/server'), process.execPath, [
        tsc,
        '--noEmit',
      ]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.ok(
        existsSync(join(f.root, 'apps/server/dist/tsconfig.tsbuildinfo')),
      );
      return result;
    },
    'Package the release': () => f.pack(),
  };
  const workflow = readFileSync(
    new URL('../../../.github/workflows/deploy-ovh.yml', import.meta.url),
    'utf8',
  );
  const releaseSteps = [...workflow.matchAll(/^      - name: (.+)$/gm)]
    .map((match) => match[1])
    .filter((name) => Object.hasOwn(steps, name));
  assert.equal(releaseSteps.length, 3, 'must exercise all release steps');
  for (const name of releaseSteps) {
    const result = steps[name]();
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  }
  assert.equal(
    existsSync(join(f.root, 'apps/server/dist/tsconfig.tsbuildinfo')),
    false,
    'controlled build must remove the typecheck cache before stamping provenance',
  );
});
test('repeated controlled builds re-emit API with a real incremental TypeScript cache', (t) => {
  const f = fixture(t);
  f.file(
    'apps/server/src/main/api.ts',
    "export const buildIdentity = 'fresh-api';\n",
  );
  f.file(
    'apps/server/tsconfig.build.json',
    JSON.stringify({
      compilerOptions: {
        incremental: true,
        rootDir: 'src',
        outDir: 'dist',
        target: 'ES2022',
        module: 'ESNext',
        types: [],
      },
      include: ['src/main/api.ts'],
    }),
  );
  f.git(f.server, ['add', '.']);
  f.git(f.server, ['commit', '-qm', 'incremental server fixture']);
  const serverSha = f.git(f.server, ['rev-parse', 'HEAD']);
  f.git(f.root, [
    'update-index',
    '--cacheinfo',
    `160000,${serverSha},.private/crystal-server`,
  ]);
  f.git(f.root, ['commit', '-qm', 'pin incremental server fixture']);
  const env = {
    CRYSTAL_RELEASE_FIXTURE_TSC: createRequire(
      new URL('../../../apps/server/package.json', import.meta.url),
    ).resolve('typescript/lib/tsc.js'),
  };
  const first = f.build(env);
  assert.equal(first.status, 0, first.stderr);
  assert.ok(existsSync(join(f.root, 'apps/server/tsconfig.build.tsbuildinfo')));
  const second = f.build(env);
  assert.equal(second.status, 0, second.stderr);
  assert.match(
    readFileSync(join(f.root, 'apps/server/dist/main/api.js'), 'utf8'),
    /buildIdentity = 'fresh-api'/,
  );
  const packed = f.pack();
  assert.equal(packed.status, 0, packed.stderr);
});
test('controlled fresh build replaces stale outputs and packages matching committed assets', (t) => {
  const f = fixture(t);
  f.file('apps/server/dist/main/api.js', 'stale');
  assert.equal(f.build().status, 0);
  assert.equal(
    readFileSync(join(f.root, 'apps/server/dist/main/api.js'), 'utf8'),
    'fresh-api',
  );
  const packed = f.pack();
  assert.equal(packed.status, 0, packed.stderr);
  const listing = run(f.root, 'tar', ['-tzf', packed.stdout.trim()]);
  assert.equal(listing.status, 0);
  for (const path of [
    'RELEASE',
    'RELEASE_PROVENANCE.json',
    'apps/server/scripts/migrate-resource-catalog.ts',
    'apps/server/dist/platform/persistence/migrations/066_event.sql',
    'apps/server/dist/platform/persistence/migrations/067_trash.sql',
    'packages/render-core/dist/render_core.wasm',
  ])
    assert.ok(listing.stdout.includes(path), path);
});
test('packages the generated capture runtime without requiring its ignored source copy in the archive', (t) => {
  const f = fixture(t);
  const built = f.build();
  assert.equal(built.status, 0, built.stderr);
  const packed = f.pack();
  assert.equal(packed.status, 0, packed.stderr);
  const tarball = packed.stdout.trim();
  const listing = run(f.root, 'tar', ['-tzf', tarball]);
  assert.equal(listing.status, 0, listing.stderr);
  assert.ok(
    listing.stdout.includes('apps/server/dist/assets/render-core-capture.js'),
  );
  assert.ok(
    !listing.stdout.includes('apps/server/src/assets/render-core-capture.js'),
  );
  const capture = run(f.root, 'tar', [
    '-xzOf',
    tarball,
    './apps/server/dist/assets/render-core-capture.js',
  ]);
  assert.equal(capture.status, 0, capture.stderr);
  assert.equal(capture.stdout, 'fresh-capture');
  const provenance = run(f.root, 'tar', [
    '-xzOf',
    tarball,
    './RELEASE_PROVENANCE.json',
  ]);
  assert.equal(provenance.status, 0, provenance.stderr);
  assert.ok(
    JSON.parse(provenance.stdout).files.some(
      (file) =>
        file.path === 'apps/server/dist/assets/render-core-capture.js' &&
        /^[a-f0-9]{64}$/.test(file.sha256),
    ),
  );
});
for (const change of [
  'public dirty',
  'public untracked',
  'private dirty',
  'private untracked',
  'drift',
  'missing provenance',
  'stale api',
  'stale capture runtime',
  'missing capture runtime',
  'unexpected copied asset',
  'missing SQL',
  'missing wasm',
  'missing CLI',
  'new source commit',
])
  test(`release refuses ${change}`, (t) => {
    const f = fixture(t);
    assert.equal(f.build().status, 0);
    if (change === 'public dirty') f.file('package.json', '{"changed":true}');
    if (change === 'public untracked') f.file('new-source.ts');
    if (change === 'private dirty')
      f.file('.private/crystal-server/apps/server/src/main/api.ts', 'changed');
    if (change === 'private untracked')
      f.file('.private/crystal-server/apps/server/src/new.ts');
    if (change === 'drift') {
      f.file('.private/crystal-server/apps/server/src/main/api.ts', 'new');
      f.git(f.server, ['add', '.']);
      f.git(f.server, ['commit', '-qm', 'new backend']);
    }
    if (change === 'new source commit') {
      f.file('package.json', '{"new":true}');
      f.git(f.root, ['add', 'package.json']);
      f.git(f.root, ['commit', '-qm', 'new public']);
    }
    const removes = {
      'missing provenance': 'packages/render-core/dist/release-provenance.json',
      'missing SQL':
        'apps/server/dist/platform/persistence/migrations/067_trash.sql',
      'missing wasm': 'packages/render-core/dist/render_core.wasm',
      'missing capture runtime':
        'apps/server/dist/assets/render-core-capture.js',
      'missing CLI': 'apps/server/scripts/migrate-resource-catalog.ts',
    };
    if (removes[change]) rmSync(join(f.root, removes[change]));
    if (change === 'stale api') f.file('apps/server/dist/main/api.js', 'stale');
    if (change === 'stale capture runtime')
      f.file('apps/server/dist/assets/render-core-capture.js', 'stale');
    if (change === 'unexpected copied asset')
      f.file('apps/server/dist/assets/unexpected.js', 'stale');
    const result = f.pack({ ALLOW_SUBMODULE_DRIFT: '1' });
    assert.notEqual(result.status, 0, change);
    assert.equal(
      existsSync(join(f.root, 'out')),
      false,
      'must reject before creating output',
    );
  });
test('dirty source refuses controlled build before deleting previous artifacts', (t) => {
  const f = fixture(t);
  f.file('apps/server/dist/main/api.js', 'keep');
  f.file('new-source.ts');
  assert.notEqual(f.build().status, 0);
  assert.equal(
    readFileSync(join(f.root, 'apps/server/dist/main/api.js'), 'utf8'),
    'keep',
  );
});

test('symlink-invoked archive verifier refuses missing provenance rather than skipping entrypoint', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'crystal-verifier-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, 'verify.mjs');
  symlinkSync(
    new URL('../release-provenance.mjs', import.meta.url).pathname,
    link,
  );
  const result = spawnSync(process.execPath, [link, 'archive', dir], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /verification refused/);
});
test('packaging consumes complete public and private archives without a short-read pipe failure', (t) => {
  const f = fixture(t);
  f.file('packages/archive-fixture/padding.bin', 'x'.repeat(1024 * 1024));
  f.git(f.root, ['add', 'packages/archive-fixture/padding.bin']);
  f.git(f.root, ['commit', '-qm', 'archive size fixture']);
  assert.equal(f.build().status, 0);
  const packed = f.pack();
  assert.equal(packed.status, 0, packed.stderr);
  assert.equal(run(f.root, 'tar', ['-tzf', packed.stdout.trim()]).status, 0);
});
