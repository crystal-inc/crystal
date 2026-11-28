/**
 * Crystal's Node runtime for the on-device helpers (the local AI executor and the
 * local MCP server), published once per Node version and installed by the app on
 * first launch (`src-tauri/src/local_ai/node_runtime`).
 *
 * The runtime is the official Node release re-signed with Crystal's Developer ID
 * and only the JIT entitlements (`entitlements/node.plist`) — the same binary the
 * app bundle used to ship — plus npm. The official build also carries
 * `get-task-allow`, disabled library validation and DYLD variables, which would
 * let any process of the user attach to a helper holding device keys.
 *
 *   pnpm --filter native node-runtime build --arch arm64 --identity "Developer ID Application: …"
 *   pnpm --filter native node-runtime verify --arch arm64
 *
 * `build` writes the archive and its catalog entry; publish the archive as a
 * release asset of crystal-inc/crystal-releases and paste the entry into
 * `src-tauri/src/local_ai/node_runtime/catalog.json`. `verify` checks the
 * published asset against that catalog; a release runs it before packaging.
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
import { z } from 'zod';

const execFile = promisify(execFileCallback);

export type NodeArch = 'arm64' | 'x64';

/** The official release the runtime is built from (nodejs.org SHASUMS256.txt). */
export const OFFICIAL_NODE = {
  version: '24.22.3',
  archives: {
    arm64: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd',
    x64: '977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7',
  },
} as const satisfies {
  version: string;
  archives: Record<NodeArch, string>;
};

const nativeRoot = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const catalogPath = join(
  nativeRoot,
  'src-tauri/src/local_ai/node_runtime/catalog.json',
);

const artifactSchema = z
  .object({
    architecture: z.enum(['aarch64', 'x86_64']),
    url: z.string().url(),
    download_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    download_bytes: z.number().int().positive(),
    tree_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    installed_bytes: z.number().int().positive(),
  })
  .strict();
export type NodeRuntimeArtifact = z.infer<typeof artifactSchema>;
const catalogSchema = z
  .object({
    schema: z.literal(1),
    version: z.string(),
    team: z.string(),
    artifacts: z.array(artifactSchema),
  })
  .strict();

const catalogArchitecture = (arch: NodeArch) =>
  arch === 'arm64' ? 'aarch64' : 'x86_64';

export const archiveName = (version: string, arch: NodeArch) =>
  `crystal-node-${version}-darwin-${arch}.tar.xz`;

const sha256 = (bytes: Buffer | string) =>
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

async function download(url: string, expectedSha256: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`NODE_RUNTIME_DOWNLOAD_FAILED ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== expectedSha256)
    throw new Error(`NODE_RUNTIME_DIGEST_MISMATCH ${url}`);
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
    arch: NodeArch;
    identity: string;
    outputDirectory: string;
    baseUrl: string;
    exec?: Run;
  }>,
): Promise<NodeRuntimeArtifact> {
  const exec = input.exec ?? run;
  const { version } = OFFICIAL_NODE;
  const work = await mkdtemp(join(tmpdir(), 'crystal-node-runtime-'));
  try {
    const name = `node-v${version}-darwin-${input.arch}`;
    const official = await download(
      `https://nodejs.org/dist/v${version}/${name}.tar.gz`,
      OFFICIAL_NODE.archives[input.arch],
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
      url: `${input.baseUrl}/${archiveName(version, input.arch)}`,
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

export async function readNodeRuntimeCatalog() {
  return catalogSchema.parse(JSON.parse(await readFile(catalogPath, 'utf8')));
}

/**
 * The runtime the app's catalog pins for `arch` is published, unpacks to the
 * pinned tree, is signed by Crystal's team and runs. A release must not ship a
 * catalog its users cannot install.
 */
export async function verifyPublishedNodeRuntime(
  arch: NodeArch,
  exec: Run = run,
): Promise<void> {
  const catalog = await readNodeRuntimeCatalog();
  const artifact = catalog.artifacts.find(
    (entry) => entry.architecture === catalogArchitecture(arch),
  );
  if (!artifact) throw new Error('NODE_RUNTIME_NOT_IN_CATALOG');
  const work = await mkdtemp(join(tmpdir(), 'crystal-node-runtime-check-'));
  try {
    const bytes = await download(artifact.url, artifact.download_sha256);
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
    await checkRuntime(root, catalog.version, exec);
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
  const arch = z.enum(['arm64', 'x64']).parse(option('arch') ?? process.arch);
  const work =
    command === 'build'
      ? buildNodeRuntime({
          arch,
          identity: z
            .string()
            .startsWith('Developer ID Application:')
            .parse(option('identity')),
          outputDirectory: resolve(option('out') ?? 'node-runtime'),
          baseUrl:
            option('base-url') ??
            `https://github.com/crystal-inc/crystal-releases/releases/download/node-runtime-${OFFICIAL_NODE.version}`,
        }).then((artifact) => console.log(JSON.stringify(artifact, null, 2)))
      : command === 'verify'
        ? verifyPublishedNodeRuntime(arch)
        : Promise.reject(
            new Error('usage: node-runtime build|verify --arch arm64|x64'),
          );
  work.catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
