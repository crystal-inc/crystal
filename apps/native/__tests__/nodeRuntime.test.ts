import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import {
  assembleRuntime,
  officialArchiveDigest,
  parseNodeRuntimeCatalog,
  readNodeRuntimeCatalog,
  readNodeRuntimeVersion,
  treeDigest,
} from '../scripts/build/nodeRuntime';

async function snapshot(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  async function visit(directory: string, relative = ''): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path, name);
      else
        files[name] = createHash('sha256')
          .update(await readFile(path))
          .digest('hex');
    }
  }
  await visit(root);
  return files;
}

it('computes the tree digest the app pins (node_runtime/install.rs pins the same value)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-node-tree-'));
  try {
    for (const [path, content, executable] of [
      ['bin/node', '#!/bin/sh\nexit 0\n', true],
      ['bin/npm', '#!/usr/bin/env node\n', true],
      ['lib/node_modules/npm/bin/npm-cli.js', 'cli', false],
      ['lib/node_modules/npm/npmrc', 'prefix=${HOME}/.local\n', false],
    ] as const) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
      await chmod(join(root, path), executable ? 0o755 : 0o644);
    }
    await writeFile(join(root, 'lib', '.DS_Store'), 'finder');
    expect(await treeDigest(root)).toEqual({
      sha256:
        'c5cb30441cc831357acafd125bafe6517c47fe7708319e2047c6c3e04ce2c58f',
      bytes: 62,
    });
    await symlink('/bin/sh', join(root, 'bin', 'sh'));
    await expect(treeDigest(root)).rejects.toThrow(
      'NODE_RUNTIME_SYMLINK_OR_SPECIAL_FILE',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('pins the published runtime of the one Node version, for both architectures', async () => {
  const catalog = await readNodeRuntimeCatalog();
  // `node_runtime/version` is the source; the catalog is what `sync` wrote for it.
  expect(catalog.version).toBe(await readNodeRuntimeVersion());
  expect(catalog.team).toBe('KJPZQMTCQU');
  expect(
    catalog.artifacts.map((artifact) => artifact.architecture).sort(),
  ).toEqual(['aarch64', 'x86_64']);
  for (const artifact of catalog.artifacts)
    expect(artifact.url).toMatch(
      new RegExp(
        `^https://github\\.com/crystal-inc/crystal-releases/releases/download/node-runtime-${catalog.version}/crystal-node-${catalog.version}-darwin-(arm64|x64)\\.tar\\.xz$`,
      ),
    );
});

it('keeps global npm installs and configuration outside the verified runtime while respecting user configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-npm-boundary-'));
  try {
    // An official release layout: bin/node and lib/node_modules/npm.
    const official = join(root, 'official');
    await mkdir(join(official, 'bin'), { recursive: true });
    await mkdir(join(official, 'lib', 'node_modules'), { recursive: true });
    await writeFile(join(official, 'bin', 'node'), 'fixture runtime');
    const npmDirectory = dirname(
      dirname(await realpath(join(dirname(process.execPath), 'npm'))),
    );
    await symlink(npmDirectory, join(official, 'lib', 'node_modules', 'npm'));
    const runtime = join(root, 'runtime');
    await assembleRuntime(official, runtime);
    expect(await readdir(join(runtime, 'bin'))).toEqual(['node', 'npm', 'npx']);
    expect(await readFile(join(runtime, 'bin', 'npm'), 'utf8')).toBe(
      "#!/usr/bin/env node\nrequire('../lib/node_modules/npm/bin/npm-cli.js');\n",
    );

    const home = join(root, 'home');
    const project = join(root, 'project');
    await mkdir(home);
    await mkdir(project);
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ name: 'crystal-offline-fixture', version: '1.0.0' }),
    );
    const run = promisify(execFile);
    const npm = (args: string[]) =>
      run(
        process.execPath,
        [
          join(runtime, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
          ...args,
        ],
        {
          cwd: project,
          timeout: 7000,
          env: {
            HOME: home,
            PATH: `${join(runtime, 'bin')}:/usr/bin:/bin`,
            npm_config_update_notifier: 'false',
            npm_config_cache: join(root, 'cache'),
          },
        },
      );
    const before = await snapshot(runtime);
    expect((await npm(['config', 'get', 'prefix'])).stdout.trim()).toBe(
      join(home, '.local'),
    );
    await npm([
      'install',
      '--global',
      project,
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    ]);
    expect(
      await realpath(
        join(home, '.local', 'lib', 'node_modules', 'crystal-offline-fixture'),
      ),
    ).toBe(await realpath(project));
    await npm(['config', 'set', 'fund', 'false', '--global']);
    expect(
      await readFile(join(home, '.local', 'etc', 'npmrc'), 'utf8'),
    ).toContain('fund=false');
    const custom = join(root, 'custom-global');
    await writeFile(join(home, '.npmrc'), `prefix=${custom}\n`);
    expect((await npm(['config', 'get', 'prefix'])).stdout.trim()).toBe(custom);
    expect(await snapshot(runtime)).toEqual(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('reads an official archive digest from the release SHASUMS256.txt', () => {
  const shasums = [
    `${'a'.repeat(64)}  node-v24.23.0-darwin-arm64.tar.gz`,
    `${'b'.repeat(64)}  node-v24.23.0-darwin-arm64.tar.xz`,
    `${'c'.repeat(64)}  node-v24.23.0-darwin-x64.tar.gz`,
    '',
  ].join('\n');
  expect(
    officialArchiveDigest(shasums, 'node-v24.23.0-darwin-x64.tar.gz'),
  ).toBe('c'.repeat(64));
  expect(() =>
    officialArchiveDigest(shasums, 'node-v24.23.0-linux-x64.tar.gz'),
  ).toThrow('NODE_RUNTIME_OFFICIAL_ARCHIVE_MISSING');
});

it('refuses a catalog whose entries do not belong to its own release', async () => {
  const catalog = await readNodeRuntimeCatalog();
  expect(parseNodeRuntimeCatalog(structuredClone(catalog))).toEqual(catalog);
  const other = structuredClone(catalog) as { version: string };
  other.version = '24.99.0';
  expect(() => parseNodeRuntimeCatalog(other)).toThrow(
    'NODE_RUNTIME_CATALOG_INVALID',
  );
  expect(() => parseNodeRuntimeCatalog({ ...catalog, extra: true })).toThrow(
    'NODE_RUNTIME_CATALOG_INVALID',
  );
});
