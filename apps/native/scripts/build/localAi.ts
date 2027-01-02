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
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { previewApp } from '../release/releaseArtifacts.ts';
import { desktopHelperTarget } from './desktop.ts';
import { stageDesktopNpm } from './desktopNpm.ts';
import { writeHelperManifest, type HelperManifest } from './helperManifest.ts';
import {
  catalogArchitecture,
  readNodeRuntimeCatalog,
  sha256,
  type NodeArch,
} from './nodeRuntime.ts';
import { stageDesktopProviders } from './providers/desktop.ts';

export function privateServerDirectory(repoRoot: string) {
  return join(repoRoot, '.private/crystal-server/apps/server');
}

/**
 * Keep the launcher in sync with Rust's DOWNLOAD_NAMESPACE. Preview installs a
 * separate Node runtime. Other builds share the existing per-user store.
 */
async function installedNodePath(
  targetArch: NodeArch,
  variant: LocalAiInput['variant'],
): Promise<string> {
  const catalog = await readNodeRuntimeCatalog();
  const architecture = catalogArchitecture(targetArch);
  if (!catalog.artifacts.some((a) => a.architecture === architecture))
    throw new Error('NODE_RUNTIME_ARCHITECTURE_MISSING');
  const namespace =
    variant === 'preview' ? previewApp.identifier : 'com.crystal.design';
  return `$HOME/Library/Application Support/${namespace}/runtimes/node/${catalog.version}/${architecture}/bin/node`;
}

/**
 * Builds that shipped Node registered external MCP clients (Claude Code, Codex, Cursor) with
 * `local-ai/bin/node` inside the app bundle as their command. That path now launches the
 * installed runtime, so those registrations keep working as soon as the runtime is installed,
 * and current builds still write it for the stdio bridge.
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
 * Finder metadata. Finder writes it into any folder it shows, at any moment
 * (also into a build stage while it is being assembled) so it is never part of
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
        if (!isPackaged(path)) continue;
        const name = relative(root, path).split(sep).join('/');
        hashes[name] = `sha256:${sha256(await readFile(path))}`;
      } else throw new Error('LOCAL_AI_ARTIFACT_SYMLINK_OR_SPECIAL_FILE');
    }
  }
  await visit(root);
  return hashes;
}

type LocalAiInput = Readonly<{
  artifactDirectory: string;
  variant?: 'preview';
  mcpArtifact?: string;
  mcpWorkerArtifact?: string;
  targetArch: HelperManifest['targetArch'];
  targetPlatform?: HelperManifest['targetPlatform'];
  destination: string;
}>;

export async function prepareLocalAi(
  input: LocalAiInput,
): Promise<HelperManifest> {
  return (await stageLocalAi(input)).manifest;
}

async function stageLocalAi(
  input: LocalAiInput,
  env?: Readonly<Record<string, string | undefined>>,
) {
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
  const platform = input.targetPlatform ?? 'darwin';
  if (input.mcpArtifact && platform === 'darwin') {
    const launcher = join(destination, 'bin', 'node');
    await mkdir(join(destination, 'bin'));
    await writeFile(
      launcher,
      legacyNodeLauncher(
        await installedNodePath(input.targetArch, input.variant),
      ),
    );
    await chmod(launcher, 0o755);
  }
  if (env && platform !== 'darwin') {
    await stageDesktopNpm(destination);
    await stageDesktopProviders(destination, platform, input.targetArch, env);
  }
  return writeHelperManifest(destination, {
    protocolVersion: 1,
    // The running Mac app can reopen this bundle before restarting after an
    // update. Its original v1 reader rejects any extra manifest fields.
    ...(platform !== 'darwin' && { targetPlatform: platform }),
    targetArch: input.targetArch,
    assets: await hashFiles(destination),
  });
}

/** Desktop MCP owns the one pinned Node runtime. Only a private build may
 * map this separate executor tree into Tauri's resources. */
export async function prepareDesktopLocalAi(
  repoRoot: string,
  env: Readonly<Record<string, string | undefined>>,
  targetPlatform: string = process.platform,
  targetArch: string = process.arch,
) {
  if (env.CRYSTAL_BUNDLE_LOCAL_AI !== '1')
    throw new Error(
      'Set CRYSTAL_BUNDLE_LOCAL_AI=1 to package the private executor.',
    );
  const { platform, arch } = desktopHelperTarget(targetPlatform, targetArch);
  const server = privateServerDirectory(repoRoot);
  await stat(join(server, 'scripts/build-local-ai.ts'));
  const source = `target/crystal-local-ai/${platform}-${arch}/`;
  const { digest } = await stageLocalAi(
    {
      artifactDirectory: join(server, 'dist/local-ai'),
      destination: join(repoRoot, 'apps/native/src-tauri', source),
      targetPlatform: platform,
      targetArch: arch,
    },
    env,
  );
  return {
    resources: { [source]: 'local-ai/' },
    env: { CRYSTAL_LOCAL_AI_MANIFEST_SHA256: digest },
  };
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const repoRoot = resolve(scriptPath, '../../../../..');
  const [platform = process.platform, arch = process.arch, variant] =
    process.argv.slice(2);
  if (variant !== undefined && (variant !== 'preview' || platform !== 'darwin'))
    throw new Error('LOCAL_AI_VARIANT_UNSUPPORTED');
  if (platform === 'darwin') {
    if (arch !== 'arm64' && arch !== 'x64')
      throw new Error('LOCAL_AI_TARGET_UNSUPPORTED');
    await prepareLocalAi({
      variant,
      artifactDirectory: join(
        privateServerDirectory(repoRoot),
        'dist/local-ai',
      ),
      mcpArtifact: join(repoRoot, 'apps/mcp/dist/mcp.mjs'),
      mcpWorkerArtifact: join(repoRoot, 'apps/mcp/dist/mcp-worker.mjs'),
      destination: join(repoRoot, 'apps/native/src-tauri/resources/local-ai'),
      targetPlatform: platform,
      targetArch: arch,
    });
  } else {
    const bundle = await prepareDesktopLocalAi(
      repoRoot,
      process.env,
      platform,
      arch,
    );
    console.log(bundle.env.CRYSTAL_LOCAL_AI_MANIFEST_SHA256);
  }
}
