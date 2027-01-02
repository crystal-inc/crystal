import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  readdir,
  stat,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { prepareLocalAi } from '../scripts/build/localAi';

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

async function helperArtifact(root: string): Promise<string> {
  const artifactDirectory = join(root, 'source');
  await mkdir(join(artifactDirectory, 'assets'), { recursive: true });
  await writeFile(
    join(artifactDirectory, 'executor.mjs'),
    'process.stdout.write("ready")',
  );
  await writeFile(
    join(artifactDirectory, 'mcp-shim.mjs'),
    'process.stdout.write("shim ready")',
  );
  await writeFile(
    join(artifactDirectory, 'assets', 'phosphor-glyphs.json'),
    '{}',
  );
  return artifactDirectory;
}

it('packages executor, internal MCP shim and external MCP with hashes, and no Node runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-test-'));
  try {
    const artifactDirectory = await helperArtifact(root);
    await writeFile(join(artifactDirectory, 'metafile.json'), '{}');
    const destination = join(root, 'bundle');
    const mcpArtifact = join(root, 'mcp.mjs');
    await writeFile(mcpArtifact, 'process.stdout.write("mcp ready")');
    const mcpWorkerArtifact = join(root, 'mcp-worker.mjs');
    await writeFile(mcpWorkerArtifact, 'process.stdout.write("worker ready")');
    const manifest = await prepareLocalAi({
      artifactDirectory,
      mcpArtifact,
      mcpWorkerArtifact,
      targetPlatform: 'darwin',
      targetArch: 'arm64',
      destination,
    });
    // The Mac v1 reader in an app awaiting restart denies unknown fields.
    expect(manifest).toStrictEqual({
      protocolVersion: 1,
      targetArch: 'arm64',
      assets: Object.fromEntries(
        Object.entries(await resourceSnapshot(destination))
          .filter(([name]) => name !== 'manifest.json')
          .map(([name, digest]) => [name, `sha256:${digest}`]),
      ),
    });
    // The app installs the helpers' Node runtime itself; nothing of it is packaged. `bin/node`
    // only launches that runtime, for MCP registrations written by builds that shipped Node.
    expect((await readdir(destination)).sort()).toEqual([
      'assets',
      'bin',
      'executor.mjs',
      'manifest.json',
      'mcp-shim.mjs',
      'mcp-worker.mjs',
      'mcp.mjs',
    ]);
    expect(
      JSON.parse(await readFile(join(destination, 'manifest.json'), 'utf8')),
    ).toEqual(manifest);
    expect(await readFile(join(destination, 'mcp.mjs'), 'utf8')).toBe(
      await readFile(mcpArtifact, 'utf8'),
    );
    const launcher = join(destination, 'bin', 'node');
    expect((await stat(launcher)).mode & 0o777).toBe(0o755);
    expect(await readFile(launcher, 'utf8')).toMatch(
      /^#!\/bin\/sh\nnode="\$HOME\/Library\/Application Support\/com\.crystal\.design\/runtimes\/node\/[^/]+\/aarch64\/bin\/node"\n[\s\S]*exec "\$node" "\$@"\n$/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('points the Preview MCP launcher at the isolated Node runtime', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-preview-local-ai-'));
  try {
    const destination = join(root, 'bundle');
    const mcpArtifact = join(root, 'mcp.mjs');
    await writeFile(mcpArtifact, '');
    await prepareLocalAi({
      artifactDirectory: await helperArtifact(root),
      mcpArtifact,
      variant: 'preview',
      targetArch: 'x64',
      destination,
    });
    const launcher = await readFile(join(destination, 'bin', 'node'), 'utf8');
    expect(launcher).toContain(
      '$HOME/Library/Application Support/com.crystal.design.preview/runtimes/node/',
    );
    expect(launcher).toContain('/x86_64/bin/node"');
    expect(launcher).not.toContain('com.crystal.design/runtimes/');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('rejects an artifact without its internal MCP shim before replacing packaged resources', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-shim-'));
  try {
    const artifactDirectory = join(root, 'source');
    const destination = join(root, 'bundle');
    await mkdir(join(artifactDirectory, 'assets'), { recursive: true });
    await writeFile(join(artifactDirectory, 'executor.mjs'), 'executor');
    await mkdir(destination);
    await writeFile(join(destination, 'existing-resource'), 'preserve');

    await expect(
      prepareLocalAi({ artifactDirectory, targetArch: 'arm64', destination }),
    ).rejects.toThrow();
    expect(await readFile(join(destination, 'existing-resource'), 'utf8')).toBe(
      'preserve',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('leaves Finder metadata out of the packaged helper and its manifest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-local-ai-ds-store-'));
  try {
    const artifactDirectory = await helperArtifact(root);
    const destination = join(root, 'bundle');
    await mkdir(join(artifactDirectory, 'assets', 'prompts'), {
      recursive: true,
    });
    await writeFile(join(artifactDirectory, '.DS_Store'), 'finder');
    await writeFile(join(artifactDirectory, 'assets', '.DS_Store'), 'finder');
    await writeFile(
      join(artifactDirectory, 'assets', 'prompts', '.DS_Store'),
      'finder',
    );
    const manifest = await prepareLocalAi({
      artifactDirectory,
      targetArch: 'arm64',
      destination,
    });
    expect(
      Object.keys(manifest.assets).filter((name) => name.endsWith('.DS_Store')),
    ).toEqual([]);
    expect(
      Object.keys(await resourceSnapshot(destination)).filter((name) =>
        name.endsWith('.DS_Store'),
      ),
    ).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
