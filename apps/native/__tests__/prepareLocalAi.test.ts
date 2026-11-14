import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  realpath,
  rm,
  readdir,
} from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { expect, it } from 'vitest';
import {
  prepareLocalAi,
  refreshLocalAiManifest,
} from '../scripts/build/localAi';

async function resourceSnapshot(root: string): Promise<Record<string, string>> {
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

it('packages executor, internal MCP shim and external MCP with one validated portable Node and hashes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-test-'));
  const artifactDirectory = join(root, 'source');
  const destination = join(root, 'bundle');
  await mkdir(join(artifactDirectory, 'assets'), { recursive: true });
  await writeFile(
    join(artifactDirectory, 'executor.mjs'),
    'process.stdout.write("ready")',
  );
  await writeFile(
    join(artifactDirectory, 'mcp-shim.mjs'),
    'process.stdout.write("shim ready")',
  );
  await writeFile(join(artifactDirectory, 'assets', 'prompt.txt'), 'prompt');
  await writeFile(join(artifactDirectory, 'metafile.json'), '{}');
  const nodeBinary = join(root, 'node');
  await writeFile(nodeBinary, 'portable-node');
  const npmDirectory = join(root, 'npm');
  await mkdir(join(npmDirectory, 'bin'), { recursive: true });
  await writeFile(join(npmDirectory, 'bin', 'npm-cli.js'), 'npm cli fixture');
  await writeFile(
    join(npmDirectory, 'package.json'),
    JSON.stringify({ name: 'npm', version: '11.0.0' }),
  );
  await mkdir(join(npmDirectory, '__pycache__'));
  await writeFile(
    join(npmDirectory, '__pycache__', 'fixture.cpython-313.pyc'),
    'local cache',
  );
  await writeFile(join(npmDirectory, 'legacy.pyc'), 'legacy cache');
  const mcpArtifact = join(root, 'mcp.mjs');
  await writeFile(mcpArtifact, 'process.stdout.write("mcp ready")');
  const mcpWorkerArtifact = join(root, 'mcp-worker.mjs');
  await writeFile(mcpWorkerArtifact, 'process.stdout.write("worker ready")');
  const manifest = await prepareLocalAi(
    {
      artifactDirectory,
      mcpArtifact,
      mcpWorkerArtifact,
      nodeBinary,
      npmDirectory,
      targetArch: 'arm64',
      destination,
    },
    {
      inspectNode: async () => ({
        version: 'v22.13.0',
        arch: 'arm64',
        portable: true,
      }),
    },
  );
  expect(
    await readFile(join(destination, 'npm', 'bin', 'npm-cli.js'), 'utf8'),
  ).toBe('npm cli fixture');
  expect(manifest.assets['npm/bin/npm-cli.js']).toMatch(/^sha256:/);
  expect(await readdir(join(destination, 'npm'))).not.toContain('__pycache__');
  expect(await readdir(join(destination, 'npm'))).not.toContain('legacy.pyc');
  expect(await readFile(join(destination, 'bin', 'npm'), 'utf8')).toContain(
    '../npm/bin/npm-cli.js',
  );
  expect(manifest.protocolVersion).toBe(1);
  expect(manifest.targetArch).toBe('arm64');
  expect(manifest.assets['executor.mjs']).toMatch(/^sha256:[a-f0-9]{64}$/u);
  expect(await readFile(join(destination, 'mcp-shim.mjs'), 'utf8')).toBe(
    'process.stdout.write("shim ready")',
  );
  expect(manifest.assets['mcp-shim.mjs']).toBe(
    `sha256:${createHash('sha256')
      .update('process.stdout.write("shim ready")')
      .digest('hex')}`,
  );
  expect(manifest.assets['mcp.mjs']).toBe(
    `sha256:${createHash('sha256')
      .update(await readFile(mcpArtifact))
      .digest('hex')}`,
  );
  expect(await readFile(join(destination, 'mcp.mjs'), 'utf8')).toBe(
    await readFile(mcpArtifact, 'utf8'),
  );
  const worker = await readFile(join(destination, 'mcp-worker.mjs'));
  expect(worker).toEqual(await readFile(mcpWorkerArtifact));
  expect(manifest.assets['mcp-worker.mjs']).toBe(
    'sha256:' + createHash('sha256').update(worker).digest('hex'),
  );
  expect(await readFile(join(destination, 'bin', 'node'), 'utf8')).toBe(
    'portable-node',
  );
  expect(await readFile(join(destination, 'executor.mjs'), 'utf8')).toContain(
    'ready',
  );
});

it('rejects architecture mismatch and dynamically linked runtimes before packaging', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-test-'));
  const input = {
    artifactDirectory: root,
    nodeBinary: join(root, 'node'),
    targetArch: 'arm64' as const,
    destination: join(root, 'bundle'),
  };
  await expect(
    prepareLocalAi(input, {
      inspectNode: async () => ({
        version: 'v22.1.0',
        arch: 'x64',
        portable: true,
      }),
    }),
  ).rejects.toThrow();
  await expect(
    prepareLocalAi(input, {
      inspectNode: async () => ({
        version: 'v22.1.0',
        arch: 'arm64',
        portable: false,
      }),
    }),
  ).rejects.toThrow();
});

it('rejects an artifact without its internal MCP shim before replacing packaged resources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-shim-'));
  try {
    const artifactDirectory = join(root, 'source');
    const destination = join(root, 'bundle');
    const npmDirectory = join(root, 'npm');
    const nodeBinary = join(root, 'node');
    await mkdir(join(artifactDirectory, 'assets'), { recursive: true });
    await writeFile(join(artifactDirectory, 'executor.mjs'), 'executor');
    await mkdir(join(npmDirectory, 'bin'), { recursive: true });
    await writeFile(join(npmDirectory, 'bin', 'npm-cli.js'), 'npm');
    await writeFile(nodeBinary, 'node');
    await mkdir(destination);
    await writeFile(join(destination, 'existing-resource'), 'preserve');

    await expect(
      prepareLocalAi(
        {
          artifactDirectory,
          nodeBinary,
          npmDirectory,
          targetArch: 'arm64',
          destination,
        },
        {
          inspectNode: async () => ({
            version: 'v22.13.0',
            arch: 'arm64',
            portable: true,
          }),
        },
      ),
    ).rejects.toThrow();
    expect(await readFile(join(destination, 'existing-resource'), 'utf8')).toBe(
      'preserve',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('refreshes the Node hash after nested signing changes its bytes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-sign-'));
  const resources = join(
    root,
    'Crystal.app',
    'Contents',
    'Resources',
    'local-ai',
  );
  await mkdir(join(resources, 'bin'), { recursive: true });
  await writeFile(join(resources, 'bin', 'node'), 'signed-node');
  await writeFile(join(resources, 'mcp-shim.mjs'), 'shim');
  const shimHash = `sha256:${createHash('sha256').update('shim').digest('hex')}`;
  await writeFile(
    join(resources, 'manifest.json'),
    JSON.stringify({
      assets: { 'bin/node': 'sha256:old', 'mcp-shim.mjs': shimHash },
    }),
  );
  await refreshLocalAiManifest(join(root, 'Crystal.app'));
  const manifest = JSON.parse(
    await readFile(join(resources, 'manifest.json'), 'utf8'),
  ) as { assets: Record<string, string> };
  expect(manifest.assets['bin/node']).toBe(
    `sha256:${createHash('sha256').update('signed-node').digest('hex')}`,
  );
  expect(manifest.assets['mcp-shim.mjs']).toBe(shimHash);
  expect(await readFile(join(resources, 'mcp-shim.mjs'), 'utf8')).toBe('shim');
});

it('keeps global npm installs and configuration outside the signed resources while respecting user configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-npm-boundary-'));
  try {
    const source = join(root, 'source');
    const destination = join(root, 'bundle');
    const home = join(root, 'home');
    const project = join(root, 'project');
    await mkdir(join(source, 'assets'), { recursive: true });
    await mkdir(home);
    await mkdir(project);
    await writeFile(join(source, 'executor.mjs'), '');
    await writeFile(join(source, 'mcp-shim.mjs'), '');
    await writeFile(
      join(project, 'package.json'),
      JSON.stringify({ name: 'crystal-offline-fixture', version: '1.0.0' }),
    );
    const npmDirectory = dirname(
      dirname(await realpath(join(dirname(process.execPath), 'npm'))),
    );
    const nodeBinary = join(root, 'node');
    await writeFile(nodeBinary, 'fixture runtime');
    await prepareLocalAi(
      {
        artifactDirectory: source,
        nodeBinary,
        npmDirectory,
        destination,
        targetArch: 'arm64',
      },
      {
        inspectNode: async () => ({
          version: process.version,
          arch: 'arm64',
          portable: true,
        }),
      },
    );
    const run = promisify(execFile);
    const npm = (args: string[]) =>
      run(
        process.execPath,
        [join(destination, 'npm', 'bin', 'npm-cli.js'), ...args],
        {
          cwd: project,
          timeout: 7000,
          env: {
            HOME: home,
            PATH: `${join(destination, 'bin')}:/usr/bin:/bin`,
            npm_config_update_notifier: 'false',
            npm_config_cache: join(root, 'cache'),
          },
        },
      );
    const before = await resourceSnapshot(destination);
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
    expect(await resourceSnapshot(destination)).toEqual(before);
    expect(await readdir(destination)).toEqual([
      'assets',
      'bin',
      'executor.mjs',
      'manifest.json',
      'mcp-shim.mjs',
      'npm',
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('requires Node 22.13 or later, where node:sqlite needs no flag', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-version-'));
  const input = {
    artifactDirectory: root,
    nodeBinary: join(root, 'node'),
    targetArch: 'arm64' as const,
    destination: join(root, 'bundle'),
  };
  const withVersion = (version: string) =>
    prepareLocalAi(input, {
      inspectNode: async () => ({ version, arch: 'arm64', portable: true }),
    });
  for (const version of ['v21.7.0', 'v22.1.0', 'v22.12.0'])
    await expect(withVersion(version)).rejects.toThrow(
      'LOCAL_AI_NODE_RUNTIME_INCOMPATIBLE',
    );
  // A supported runtime passes the check and fails later, on the missing artifact.
  for (const version of ['v22.13.0', 'v22.15.1', 'v23.0.0', 'v24.21.0'])
    await expect(withVersion(version)).rejects.not.toThrow(
      'LOCAL_AI_NODE_RUNTIME_INCOMPATIBLE',
    );
});

it('leaves Finder metadata out of the packaged helper and its manifest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-ds-store-'));
  const artifactDirectory = join(root, 'source');
  const destination = join(root, 'bundle');
  await mkdir(join(artifactDirectory, 'assets', 'icons'), { recursive: true });
  await writeFile(join(artifactDirectory, 'executor.mjs'), '');
  // The helper is refused without its turn shim, as every other fixture here
  // provides it.
  await writeFile(join(artifactDirectory, 'mcp-shim.mjs'), '');
  await writeFile(join(artifactDirectory, 'assets', 'prompt.txt'), 'prompt');
  await writeFile(join(artifactDirectory, '.DS_Store'), 'finder');
  await writeFile(join(artifactDirectory, 'assets', '.DS_Store'), 'finder');
  await writeFile(
    join(artifactDirectory, 'assets', 'icons', '.DS_Store'),
    'finder',
  );
  const nodeBinary = join(root, 'node');
  await writeFile(nodeBinary, 'portable-node');
  const npmDirectory = join(root, 'npm');
  await mkdir(join(npmDirectory, 'bin'), { recursive: true });
  await writeFile(join(npmDirectory, 'bin', 'npm-cli.js'), 'npm cli fixture');
  await writeFile(join(npmDirectory, '.DS_Store'), 'finder');
  const manifest = await prepareLocalAi(
    {
      artifactDirectory,
      nodeBinary,
      npmDirectory,
      targetArch: 'arm64',
      destination,
    },
    {
      inspectNode: async () => ({
        version: 'v22.13.0',
        arch: 'arm64',
        portable: true,
      }),
    },
  );
  expect(
    Object.keys(manifest.assets).filter((name) => name.endsWith('.DS_Store')),
  ).toEqual([]);
  expect(
    Object.keys(await resourceSnapshot(destination)).filter((name) =>
      name.endsWith('.DS_Store'),
    ),
  ).toEqual([]);
  await rm(root, { recursive: true, force: true });
});
