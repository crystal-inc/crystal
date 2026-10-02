import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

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
  const runtime = JSON.parse(node.stdout) as {
    version?: string;
    arch?: string;
    platform?: string;
  };
  const dependencies = links.stdout
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    version: runtime.version ?? '',
    arch: runtime.arch ?? '',
    portable:
      runtime.platform === 'darwin' &&
      dependencies.every(
        (line) =>
          line.startsWith('/usr/lib/') || line.startsWith('/System/Library/'),
      ),
  };
}

async function hashFiles(root: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) {
        if (entry.name === 'manifest.json') continue;
        hashes[relative(root, path)] = `sha256:${createHash('sha256')
          .update(await readFile(path))
          .digest('hex')}`;
      } else throw new Error('LOCAL_AI_ARTIFACT_SYMLINK_OR_SPECIAL_FILE');
    }
  }
  await visit(root);
  return hashes;
}

export async function prepareLocalAi(
  input: Readonly<{
    artifactDirectory: string;
    nodeBinary: string;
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
  const major = Number(/^v(\d+)\./u.exec(runtime.version)?.[1]);
  if (
    !Number.isInteger(major) ||
    major < 22 ||
    runtime.arch !== input.targetArch ||
    !runtime.portable
  )
    throw new Error('LOCAL_AI_NODE_RUNTIME_INCOMPATIBLE');
  if (
    !(await stat(join(input.artifactDirectory, 'executor.mjs'))).isFile() ||
    !(await stat(join(input.artifactDirectory, 'assets'))).isDirectory()
  )
    throw new Error('LOCAL_AI_ARTIFACT_INCOMPLETE');
  const destination = resolve(input.destination);
  await rm(destination, { recursive: true, force: true });
  await mkdir(join(destination, 'bin'), { recursive: true });
  await cp(
    join(input.artifactDirectory, 'executor.mjs'),
    join(destination, 'executor.mjs'),
  );
  await cp(
    join(input.artifactDirectory, 'assets'),
    join(destination, 'assets'),
    { recursive: true },
  );
  await cp(input.nodeBinary, join(destination, 'bin', 'node'));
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
    destination,
    nodeBinary: process.env.CRYSTAL_LOCAL_AI_NODE_BINARY ?? process.execPath,
    targetArch: process.arch === 'arm64' ? 'arm64' : 'x64',
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
