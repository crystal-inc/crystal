import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  prepareLocalAi,
  refreshLocalAiManifest,
} from '../scripts/build/localAi';

it('packages executor and MCP with one validated portable Node and hashes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-test-'));
  const artifactDirectory = join(root, 'source');
  const destination = join(root, 'bundle');
  await mkdir(join(artifactDirectory, 'assets'), { recursive: true });
  await writeFile(
    join(artifactDirectory, 'executor.mjs'),
    'process.stdout.write("ready")',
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
  const mcpArtifact = join(root, 'mcp.mjs');
  await writeFile(mcpArtifact, 'process.stdout.write("mcp ready")');
  const manifest = await prepareLocalAi(
    {
      artifactDirectory,
      mcpArtifact,
      nodeBinary,
      npmDirectory,
      targetArch: 'arm64',
      destination,
    },
    {
      inspectNode: async () => ({
        version: 'v22.1.0',
        arch: 'arm64',
        portable: true,
      }),
    },
  );
  expect(
    await readFile(join(destination, 'npm', 'bin', 'npm-cli.js'), 'utf8'),
  ).toBe('npm cli fixture');
  expect(manifest.assets['npm/bin/npm-cli.js']).toMatch(/^sha256:/);
  expect(await readFile(join(destination, 'bin', 'npm'), 'utf8')).toContain(
    '../npm/bin/npm-cli.js',
  );
  expect(manifest.protocolVersion).toBe(1);
  expect(manifest.targetArch).toBe('arm64');
  expect(manifest.assets['executor.mjs']).toMatch(/^sha256:[a-f0-9]{64}$/u);
  expect(manifest.assets['mcp.mjs']).toBe(
    `sha256:${createHash('sha256')
      .update(await readFile(mcpArtifact))
      .digest('hex')}`,
  );
  expect(await readFile(join(destination, 'mcp.mjs'), 'utf8')).toBe(
    await readFile(mcpArtifact, 'utf8'),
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
  await writeFile(
    join(resources, 'manifest.json'),
    JSON.stringify({ assets: { 'bin/node': 'sha256:old' } }),
  );
  await refreshLocalAiManifest(join(root, 'Crystal.app'));
  const manifest = JSON.parse(
    await readFile(join(resources, 'manifest.json'), 'utf8'),
  ) as { assets: Record<string, string> };
  expect(manifest.assets['bin/node']).toBe(
    `sha256:${createHash('sha256').update('signed-node').digest('hex')}`,
  );
});
