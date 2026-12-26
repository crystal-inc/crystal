/**
 * Crystal's Node runtime for the on-device helpers (the local AI executor and the
 * local MCP server), published once per Node version and installed by the app on
 * first launch (`src-tauri/src/local_ai/node_runtime`).
 *
 * The runtime is the official Node release re-signed with Crystal's Developer ID
 * and only the JIT entitlements (`entitlements/node.plist`), the same binary the
 * app bundle used to ship, plus npm. The official build also carries
 * `get-task-allow`, disabled library validation and DYLD variables, which would
 * let any process of the user attach to a helper holding device keys.
 *
 * The Node version has one source: `src-tauri/src/local_ai/node_runtime/version`.
 * To update Node, change that line on a branch and run the "Build Node runtime"
 * workflow of crystal-inc/crystal-releases on that branch. It reads the version
 * from the file, builds and signs both architectures with this script and
 * publishes them as release `node-runtime-<version>` together with the catalog
 * that pins them; a published release is never replaced. Then, on the branch:
 *
 *   pnpm --filter native node-runtime sync
 *
 * verifies the published runtime (both architectures) and writes its catalog to
 * `node_runtime/catalog.json`. Catalog entries are never written by hand, so the
 * app never pins an unpublished runtime.
 *
 *   node-runtime build --arch arm64|x64 --identity "Developer ID Application: …"
 *   node-runtime verify --arch arm64|x64
 *
 * `build` is what the workflow runs; `verify` checks the pinned runtime and runs
 * before every app release. The script needs only Node itself (no dependencies),
 * so the workflow runs it straight from a source checkout.
 */
import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

export type NodeArch = 'arm64' | 'x64';

const nativeRoot = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const catalogPath = join(
  nativeRoot,
  'src-tauri/src/local_ai/node_runtime/catalog.json',
);
const versionPath = join(
  nativeRoot,
  'src-tauri/src/local_ai/node_runtime/version',
);

export const RELEASES =
  'https://github.com/crystal-inc/crystal-releases/releases/download';
export const releaseTag = (version: string) => `node-runtime-${version}`;
const VERSION = /^\d+\.\d+\.\d+$/u;
const HEX64 = /^[0-9a-f]{64}$/u;

export interface NodeRuntimeArtifact {
  readonly architecture: 'aarch64' | 'x86_64';
  readonly url: string;
  readonly download_sha256: string;
  readonly download_bytes: number;
  readonly tree_sha256: string;
  readonly installed_bytes: number;
}
export interface NodeRuntimeCatalog {
  readonly schema: 1;
  readonly version: string;
  readonly team: string;
  readonly artifacts: readonly NodeRuntimeArtifact[];
}

function record(value: unknown, keys: readonly string[]) {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).sort().join() !== [...keys].sort().join()
  )
    throw new Error('NODE_RUNTIME_CATALOG_INVALID');
  return value as Record<string, unknown>;
}
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** The catalog the app embeds; `node_runtime/catalog.rs` reads the same shape. */
export function parseNodeRuntimeCatalog(value: unknown): NodeRuntimeCatalog {
  const catalog = record(value, ['schema', 'version', 'team', 'artifacts']);
  const { version, team, artifacts } = catalog;
  if (
    catalog.schema !== 1 ||
    typeof version !== 'string' ||
    !VERSION.test(version) ||
    typeof team !== 'string' ||
    !/^[A-Z0-9]{10}$/u.test(team) ||
    !Array.isArray(artifacts)
  )
    throw new Error('NODE_RUNTIME_CATALOG_INVALID');
  return {
    schema: 1,
    version,
    team,
    artifacts: artifacts.map((entry: unknown): NodeRuntimeArtifact => {
      const artifact = record(entry, [
        'architecture',
        'url',
        'download_sha256',
        'download_bytes',
        'tree_sha256',
        'installed_bytes',
      ]);
      const { architecture, url, download_sha256, tree_sha256 } = artifact;
      const { download_bytes, installed_bytes } = artifact;
      if (
        (architecture !== 'aarch64' && architecture !== 'x86_64') ||
        typeof url !== 'string' ||
        !url.startsWith(`${RELEASES}/${releaseTag(version)}/`) ||
        typeof download_sha256 !== 'string' ||
        !HEX64.test(download_sha256) ||
        typeof tree_sha256 !== 'string' ||
        !HEX64.test(tree_sha256) ||
        !positive(download_bytes) ||
        !positive(installed_bytes)
      )
        throw new Error('NODE_RUNTIME_CATALOG_INVALID');
      return {
        architecture,
        url,
        download_sha256,
        download_bytes,
        tree_sha256,
        installed_bytes,
      };
    }),
  };
}

/** An official archive's digest from that release's `SHASUMS256.txt` on nodejs.org. */
export function officialArchiveDigest(shasums: string, file: string): string {
  for (const line of shasums.split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(\S+)$/u.exec(line.trim());
    if (match?.[1] && match[2] === file) return match[1];
  }
  throw new Error(`NODE_RUNTIME_OFFICIAL_ARCHIVE_MISSING ${file}`);
}

/** The Node version the app runs on: the one line of `node_runtime/version`. */
export async function readNodeRuntimeVersion(): Promise<string> {
  const version = (await readFile(versionPath, 'utf8')).trim();
  if (!VERSION.test(version)) throw new Error('NODE_RUNTIME_VERSION_INVALID');
  return version;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`NODE_RUNTIME_DOWNLOAD_FAILED ${url}`);
  return response.text();
}

export const catalogArchitecture = (arch: NodeArch) =>
  arch === 'arm64' ? 'aarch64' : 'x86_64';

export const archiveName = (version: string, arch: NodeArch) =>
  `crystal-node-${version}-darwin-${arch}.tar.xz`;

export const sha256 = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * The digest the app pins: one line per regular file, `<path>\t<x|->\t<sha256>\n`
 * in byte order of the path (`node_runtime/install.rs` computes the same).
 */
export async function treeDigest(
  root: string,
): Promise<{ readonly sha256: string; readonly bytes: number }> {
  const files: { path: string; executable: boolean; absolute: string }[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.name === '.DS_Store') continue;
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.isFile())
        files.push({
          path: relative(root, absolute),
          executable: ((await stat(absolute)).mode & 0o111) !== 0,
          absolute,
        });
      else throw new Error('NODE_RUNTIME_SYMLINK_OR_SPECIAL_FILE');
    }
  }
  await visit(root);
  files.sort((a, b) =>
    Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)),
  );
  const digest = createHash('sha256');
  let bytes = 0;
  for (const file of files) {
    const content = await readFile(file.absolute);
    bytes += content.length;
    digest.update(
      `${file.path}\t${file.executable ? 'x' : '-'}\t${sha256(content)}\n`,
    );
  }
  return { sha256: digest.digest('hex'), bytes };
}

type Run = (command: string, args: readonly string[]) => Promise<string>;
const run: Run = async (command, args) =>
  (await execFile(command, [...args], { maxBuffer: 16 * 1024 * 1024 })).stdout;

export async function downloadNodeArtifact(
  url: string,
  expectedSha256: string,
  redirect: 'follow' | 'error' = 'follow',
): Promise<Buffer> {
  const response = await fetch(url, { redirect });
  if (!response.ok) throw new Error(`NODE_RUNTIME_DOWNLOAD_FAILED ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== expectedSha256)
    throw new Error(`NODE_RUNTIME_DIGEST_MISMATCH ${url}`);
  return bytes;
}

export async function verifiedDownload(
  cache: string,
  url: string,
  hash: string,
) {
  const path = join(cache, hash);
  const cached = await readFile(path).catch(() => undefined);
  if (cached && sha256(cached) === hash) return cached;
  const bytes = await downloadNodeArtifact(url, hash, 'error');
  await mkdir(cache, { recursive: true });
  await writeFile(path, bytes);
  return bytes;
}

const isPackaged = (source: string) =>
  basename(source) !== '.DS_Store' &&
  basename(source) !== '__pycache__' &&
  !/\.py[co]$/u.test(source);

/**
 * Lay out the runtime tree from an unpacked official release: `bin/node`, npm and
 * the `npm`/`npx` launchers. npm's built-in configuration sends global installs
 * to ~/.local, never into the verified runtime; user configuration still wins.
 */
export async function assembleRuntime(
  official: string,
  destination: string,
): Promise<void> {
  await mkdir(join(destination, 'bin'), { recursive: true });
  await cp(join(official, 'bin', 'node'), join(destination, 'bin', 'node'));
  await chmod(join(destination, 'bin', 'node'), 0o755);
  const npm = join(destination, 'lib', 'node_modules', 'npm');
  await cp(join(official, 'lib', 'node_modules', 'npm'), npm, {
    recursive: true,
    dereference: true,
    filter: isPackaged,
  });
  const npmrc = join(npm, 'npmrc');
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
      `#!/usr/bin/env node\nrequire('../lib/node_modules/npm/bin/${entry}');\n`,
    );
    await chmod(path, 0o755);
  }
}

/** The signed runtime must start, report its version and run JIT code. */
async function checkRuntime(root: string, version: string, exec: Run) {
  const node = join(root, 'bin', 'node');
  if ((await exec(node, ['--version'])).trim() !== `v${version}`)
    throw new Error('NODE_RUNTIME_VERSION_MISMATCH');
  await exec(node, [
    '-e',
    'const f = new Function("return 42"); if (f() !== 42) process.exit(1); require("node:sqlite")',
  ]);
}

async function pack(root: string, archive: string, exec: Run) {
  // bsdtar: regular files and directories only, no Apple metadata or owners. xz level 9
  // (a 64 MiB dictionary) downloads ~38% smaller than gzip; the app's decoder allows 128 MiB.
  await exec('/usr/bin/tar', [
    '--no-mac-metadata',
    '--no-xattrs',
    '--no-acls',
    '--uid',
    '0',
    '--gid',
    '0',
    '--numeric-owner',
    '--options',
    'xz:compression-level=9',
    '-cJf',
    archive,
    '-C',
    root,
    'bin',
    'lib',
  ]);
}

export async function buildNodeRuntime(
  input: Readonly<{
    version: string;
    arch: NodeArch;
    identity: string;
    outputDirectory: string;
    exec?: Run;
  }>,
): Promise<NodeRuntimeArtifact> {
  const exec = input.exec ?? run;
  const { version } = input;
  if (!VERSION.test(version)) throw new Error('NODE_RUNTIME_VERSION_INVALID');
  const work = await mkdtemp(join(tmpdir(), 'crystal-node-runtime-'));
  try {
    const name = `node-v${version}-darwin-${input.arch}`;
    const dist = `https://nodejs.org/dist/v${version}`;
    const official = await downloadNodeArtifact(
      `${dist}/${name}.tar.gz`,
      officialArchiveDigest(
        await fetchText(`${dist}/SHASUMS256.txt`),
        `${name}.tar.gz`,
      ),
    );
    await writeFile(join(work, 'official.tar.gz'), official);
    await exec('/usr/bin/tar', [
      '-xzf',
      join(work, 'official.tar.gz'),
      '-C',
      work,
    ]);
    const runtime = join(work, 'runtime');
    await assembleRuntime(join(work, name), runtime);
    await exec('/usr/bin/codesign', [
      '--force',
      '--sign',
      input.identity,
      '--options',
      'runtime',
      '--timestamp',
      '--entitlements',
      join(nativeRoot, 'src-tauri/entitlements/node.plist'),
      join(runtime, 'bin', 'node'),
    ]);
    await checkRuntime(runtime, version, exec);
    const tree = await treeDigest(runtime);
    await mkdir(input.outputDirectory, { recursive: true });
    const archive = join(
      input.outputDirectory,
      archiveName(version, input.arch),
    );
    await pack(runtime, archive, exec);
    const bytes = await readFile(archive);
    const artifact: NodeRuntimeArtifact = {
      architecture: catalogArchitecture(input.arch),
      url: `${RELEASES}/${releaseTag(version)}/${archiveName(version, input.arch)}`,
      download_sha256: sha256(bytes),
      download_bytes: bytes.length,
      tree_sha256: tree.sha256,
      installed_bytes: tree.bytes,
    };
    await writeFile(`${archive}.json`, JSON.stringify(artifact, null, 2));
    return artifact;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function readNodeRuntimeCatalog(): Promise<NodeRuntimeCatalog> {
  return parseNodeRuntimeCatalog(
    JSON.parse(await readFile(catalogPath, 'utf8')),
  );
}

/**
 * Pin the runtime the workflow published for `node_runtime/version`: its catalog
 * as built.
 * Both architectures are verified before the app's catalog changes; only this
 * Mac's own architecture can also be run.
 */
export async function syncNodeRuntimeCatalog(): Promise<NodeRuntimeCatalog> {
  const version = await readNodeRuntimeVersion();
  const catalog = parseNodeRuntimeCatalog(
    JSON.parse(
      await fetchText(`${RELEASES}/${releaseTag(version)}/catalog.json`),
    ),
  );
  const architectures = catalog.artifacts.map((a) => a.architecture).sort();
  if (catalog.version !== version || architectures.join() !== 'aarch64,x86_64')
    throw new Error('NODE_RUNTIME_CATALOG_INVALID');
  const host: NodeArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  for (const arch of ['arm64', 'x64'] as const)
    await verifyRuntime(catalog, arch, { execute: arch === host });
  await writeFile(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`);
  return catalog;
}

/**
 * The runtime the app's catalog pins for `arch` is published, unpacks to the
 * pinned tree, is signed by Crystal's team and runs. A release must not ship a
 * catalog its users cannot install.
 */
export async function verifyPublishedNodeRuntime(
  arch: NodeArch,
): Promise<void> {
  await verifyRuntime(await readNodeRuntimeCatalog(), arch, { execute: true });
}

async function verifyRuntime(
  catalog: NodeRuntimeCatalog,
  arch: NodeArch,
  options: Readonly<{ execute: boolean }>,
  exec: Run = run,
): Promise<void> {
  const artifact = catalog.artifacts.find(
    (entry) => entry.architecture === catalogArchitecture(arch),
  );
  if (!artifact) throw new Error('NODE_RUNTIME_NOT_IN_CATALOG');
  const work = await mkdtemp(join(tmpdir(), 'crystal-node-runtime-check-'));
  try {
    const bytes = await downloadNodeArtifact(
      artifact.url,
      artifact.download_sha256,
    );
    if (bytes.length !== artifact.download_bytes)
      throw new Error('NODE_RUNTIME_SIZE_MISMATCH');
    await writeFile(join(work, 'runtime.tar.xz'), bytes);
    const root = join(work, 'runtime');
    await mkdir(root);
    await exec('/usr/bin/tar', [
      '-xJf',
      join(work, 'runtime.tar.xz'),
      '-C',
      root,
    ]);
    const tree = await treeDigest(root);
    if (
      tree.sha256 !== artifact.tree_sha256 ||
      tree.bytes !== artifact.installed_bytes
    )
      throw new Error('NODE_RUNTIME_TREE_MISMATCH');
    await exec('/usr/bin/codesign', [
      '--verify',
      '--strict',
      '-R',
      `=anchor apple generic and certificate leaf[subject.OU] = "${catalog.team}"`,
      join(root, 'bin', 'node'),
    ]);
    if (options.execute) await checkRuntime(root, catalog.version, exec);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const [command, ...rest] = process.argv.slice(2);
  const option = (name: string) => {
    const index = rest.indexOf(`--${name}`);
    return index >= 0 ? rest[index + 1] : undefined;
  };
  const arch = option('arch') ?? process.arch;
  const identity = option('identity') ?? '';
  const work =
    arch !== 'arm64' && arch !== 'x64'
      ? Promise.reject(new Error('NODE_RUNTIME_ARCH_INVALID'))
      : command === 'build'
        ? identity.startsWith('Developer ID Application:')
          ? readNodeRuntimeVersion().then((version) =>
              buildNodeRuntime({
                version,
                arch,
                identity,
                outputDirectory: resolve(option('out') ?? 'node-runtime'),
              }).then((artifact) =>
                console.log(JSON.stringify(artifact, null, 2)),
              ),
            )
          : Promise.reject(new Error('NODE_RUNTIME_IDENTITY_INVALID'))
        : command === 'verify'
          ? verifyPublishedNodeRuntime(arch)
          : command === 'sync'
            ? syncNodeRuntimeCatalog().then((catalog) =>
                console.log(`Pinned Node ${catalog.version}.`),
              )
            : Promise.reject(
                new Error(
                  'usage: node-runtime build|verify|sync [--arch arm64|x64]',
                ),
              );
  work.catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
