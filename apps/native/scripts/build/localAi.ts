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
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The helper scripts and their assets. The Node runtime they run on is not part
 * of the app bundle: the app installs Crystal's published runtime on first
 * launch (`src-tauri/src/local_ai/node_runtime`, built by `nodeRuntime.ts`).
 */
export interface LocalAiArtifactManifest {
  readonly protocolVersion: 1;
  readonly targetArch: 'arm64' | 'x64';
  readonly assets: Readonly<Record<string, string>>;
}

/**
 * Where the app installs Crystal's Node runtime (`node_runtime`, in the per-user store every
 * Crystal app shares), as a shell path. The version and the architecture come from the pinned
 * catalog, so the launcher below always names the runtime this build installs.
 */
async function installedNodePath(targetArch: 'arm64' | 'x64'): Promise<string> {
  const catalog = JSON.parse(
    await readFile(
      fileURLToPath(
        new URL(
          '../../src-tauri/src/local_ai/node_runtime/catalog.json',
          import.meta.url,
        ),
      ),
      'utf8',
    ),
  ) as { version: string; artifacts: { architecture: string }[] };
  const architecture = targetArch === 'arm64' ? 'aarch64' : 'x86_64';
  if (!catalog.artifacts.some((a) => a.architecture === architecture))
    throw new Error('NODE_RUNTIME_ARCHITECTURE_MISSING');
  return `$HOME/Library/Application Support/com.crystal.design/runtimes/node/${catalog.version}/${architecture}/bin/node`;
}

/**
 * Builds that shipped Node registered external MCP clients (Claude Code, Codex, Cursor) with
 * `local-ai/bin/node` inside the app bundle as their command. That path now launches the
 * installed runtime, so those registrations keep working as soon as the runtime is installed;
 * the first MCP start then rewrites them to the runtime itself.
 */
function legacyNodeLauncher(node: string): string {
  return `#!/bin/sh
node="${node}"
if [ ! -x "$node" ]; then
  echo "Crystal is still installing its Node runtime. Open Crystal while online, then try again." >&2
  exit 1
fi
exec "$node" "$@"
`;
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

export async function prepareLocalAi(
  input: Readonly<{
    artifactDirectory: string;
    mcpArtifact?: string;
    mcpWorkerArtifact?: string;
    targetArch: 'arm64' | 'x64';
    destination: string;
  }>,
): Promise<LocalAiArtifactManifest> {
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
  const destination = resolve(input.destination);
  await rm(destination, { recursive: true, force: true, maxRetries: 5 });
  await mkdir(destination, { recursive: true });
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
  for (const [source, name] of mcpArtifacts) {
    if (source) await cp(source, join(destination, name));
  }
  if (input.mcpArtifact) {
    const launcher = join(destination, 'bin', 'node');
    await mkdir(join(destination, 'bin'));
    await writeFile(
      launcher,
      legacyNodeLauncher(await installedNodePath(input.targetArch)),
    );
    await chmod(launcher, 0o755);
  }
  const manifest: LocalAiArtifactManifest = {
    protocolVersion: 1,
    targetArch: input.targetArch,
    assets: await hashFiles(destination),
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
    mcpArtifact: join(repoRoot, 'apps', 'mcp', 'dist', 'mcp.mjs'),
    mcpWorkerArtifact: join(repoRoot, 'apps', 'mcp', 'dist', 'mcp-worker.mjs'),
    destination,
    targetArch: process.arch === 'arm64' ? 'arm64' : 'x64',
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
