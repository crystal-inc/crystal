import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const execFile = promisify(execFileCallback);

export interface LocalAiArtifactManifest {
  readonly protocolVersion: 1;
  readonly runtimeVersion: string;
  readonly targetArch: 'arm64' | 'x64';
  readonly assets: Readonly<Record<string, string>>;
}

interface NodeInspection {
  readonly version: string;
  readonly arch: string;
  readonly portable: boolean;
}

async function inspectNode(nodeBinary: string): Promise<NodeInspection> {
  const [node, links] = await Promise.all([
    execFile(nodeBinary, [
      '-p',
      'JSON.stringify({version:process.version,arch:process.arch,platform:process.platform})',
    ]),
    execFile('/usr/bin/otool', ['-L', nodeBinary]),
  ]);
  const runtime = z
    .object({
      version: z.string(),
      arch: z.string(),
      platform: z.string(),
    })
    .parse(JSON.parse(node.stdout));
  const dependencies = links.stdout
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    version: runtime.version,
    arch: runtime.arch,
    portable:
      runtime.platform === 'darwin' &&
      dependencies.every(
        (line) =>
          line.startsWith('/usr/lib/') || line.startsWith('/System/Library/'),
      ),
  };
}

/**
 * Finder metadata. Finder writes it into any folder it shows, at any moment —
 * also into a build stage while it is being assembled — so it is never part of
 * the helper: not copied, not hashed into the manifest.
 */
const FINDER_METADATA = '.DS_Store';

function isPackaged(source: string): boolean {
  return basename(source) !== FINDER_METADATA;
}

async function hashFiles(root: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) {
        if (entry.name === 'manifest.json' || !isPackaged(path)) continue;
        hashes[relative(root, path)] = `sha256:${createHash('sha256')
          .update(await readFile(path))
          .digest('hex')}`;
      } else throw new Error('LOCAL_AI_ARTIFACT_SYMLINK_OR_SPECIAL_FILE');
    }
  }
  await visit(root);
  return hashes;
}

/**
 * Node 22.13 is the first 22.x whose `node:sqlite` (the on-device agent's journal) needs no
 * `--experimental-sqlite` flag; every later major has it too.
 */
const MINIMUM_NODE = { major: 22, minor: 13 } as const;

function supportsLocalAgentJournal(version: string): boolean {
  const match = /^v(\d+)\.(\d+)\./u.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return (
    major > MINIMUM_NODE.major ||
    (major === MINIMUM_NODE.major && minor >= MINIMUM_NODE.minor)
  );
}

export async function prepareLocalAi(
  input: Readonly<{
    artifactDirectory: string;
    mcpArtifact?: string;
    mcpWorkerArtifact?: string;
    nodeBinary: string;
    npmDirectory?: string;
    targetArch: 'arm64' | 'x64';
    destination: string;
  }>,
  dependencies: Readonly<{
    inspectNode?: (path: string) => Promise<NodeInspection>;
  }> = {},
): Promise<LocalAiArtifactManifest> {
  const runtime = await (dependencies.inspectNode ?? inspectNode)(
    input.nodeBinary,
  );
  if (
    !supportsLocalAgentJournal(runtime.version) ||
    runtime.arch !== input.targetArch ||
    !runtime.portable
  )
    throw new Error('LOCAL_AI_NODE_RUNTIME_INCOMPATIBLE');
  if (
    !(await stat(join(input.artifactDirectory, 'executor.mjs'))).isFile() ||
    !(await stat(join(input.artifactDirectory, 'mcp-shim.mjs'))).isFile() ||
    !(await stat(join(input.artifactDirectory, 'assets'))).isDirectory()
  )
    throw new Error('LOCAL_AI_ARTIFACT_INCOMPLETE');
  const mcpArtifacts = [
    [input.mcpArtifact, 'mcp.mjs'],
    [input.mcpWorkerArtifact, 'mcp-worker.mjs'],
  ] as const;
  for (const [source] of mcpArtifacts) {
    if (source && !(await stat(source)).isFile())
      throw new Error('MCP_ARTIFACT_INCOMPLETE');
  }
  const npmDirectory =
    input.npmDirectory ??
    dirname(dirname(await realpath(join(dirname(input.nodeBinary), 'npm'))));
  if (!(await stat(join(npmDirectory, 'bin', 'npm-cli.js'))).isFile())
    throw new Error('LOCAL_AI_NPM_RUNTIME_MISSING');
  const destination = resolve(input.destination);
  await rm(destination, { recursive: true, force: true, maxRetries: 5 });
  await mkdir(join(destination, 'bin'), { recursive: true });
  await cp(
    join(input.artifactDirectory, 'executor.mjs'),
    join(destination, 'executor.mjs'),
  );
  await cp(
    join(input.artifactDirectory, 'mcp-shim.mjs'),
    join(destination, 'mcp-shim.mjs'),
  );
  await cp(
    join(input.artifactDirectory, 'assets'),
    join(destination, 'assets'),
    { recursive: true, filter: isPackaged },
  );
  await cp(input.nodeBinary, join(destination, 'bin', 'node'));
  await cp(npmDirectory, join(destination, 'npm'), {
    recursive: true,
    dereference: true,
    filter: (source) =>
      isPackaged(source) &&
      basename(source) !== '__pycache__' &&
      !/\.py[co]$/u.test(source),
  });
  // Built-in defaults have lower precedence than user/project npm configuration.
  // Never derive global installations from Node's signed application location.
  const npmrc = join(destination, 'npm', 'npmrc');
  const defaults = await readFile(npmrc, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return '';
    throw error;
  });
  await writeFile(npmrc, `${defaults}\nprefix=\${HOME}/.local\n`);
  for (const [name, entry] of [
    ['npm', 'npm-cli.js'],
    ['npx', 'npx-cli.js'],
  ] as const) {
    const path = join(destination, 'bin', name);
    await writeFile(
      path,
      `#!/usr/bin/env node\nrequire('../npm/bin/${entry}');\n`,
    );
    await chmod(path, 0o755);
  }
  for (const [source, name] of mcpArtifacts) {
    if (source) await cp(source, join(destination, name));
  }
  await chmod(join(destination, 'bin', 'node'), 0o755);
  const assets = await hashFiles(destination);
  const manifest: LocalAiArtifactManifest = {
    protocolVersion: 1,
    runtimeVersion: runtime.version,
    targetArch: input.targetArch,
    assets,
  };
  await writeFile(
    join(destination, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
  );
  return manifest;
}

export async function refreshLocalAiManifest(appBundle: string): Promise<void> {
  const root = join(appBundle, 'Contents', 'Resources', 'local-ai');
  const manifestPath = join(root, 'manifest.json');
  const result = z
    .object({
      assets: z
        .record(z.string())
        .refine((assets) => Boolean(assets['bin/node'])),
    })
    .passthrough()
    .safeParse(JSON.parse(await readFile(manifestPath, 'utf8')));
  if (!result.success) throw new Error('LOCAL_AI_ARTIFACT_INVALID');
  const manifest = result.data;
  manifest.assets['bin/node'] = `sha256:${createHash('sha256')
    .update(await readFile(join(root, 'bin', 'node')))
    .digest('hex')}`;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const repoRoot = resolve(scriptPath, '..', '..', '..', '..', '..');
  const artifactDirectory = join(
    repoRoot,
    '.private',
    'crystal-server',
    'apps',
    'server',
    'dist',
    'local-ai',
  );
  const destination = join(
    repoRoot,
    'apps',
    'native',
    'src-tauri',
    'resources',
    'local-ai',
  );
  prepareLocalAi({
    artifactDirectory,
    mcpArtifact: join(repoRoot, 'apps', 'mcp', 'dist', 'mcp.mjs'),
    mcpWorkerArtifact: join(repoRoot, 'apps', 'mcp', 'dist', 'mcp-worker.mjs'),
    destination,
    nodeBinary: process.env.CRYSTAL_LOCAL_AI_NODE_BINARY ?? process.execPath,
    targetArch: process.arch === 'arm64' ? 'arm64' : 'x64',
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
