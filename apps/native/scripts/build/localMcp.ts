/** Package only the public relay and the Node executable it needs. Keep this
 * separate from resources/local-ai so a prior private build cannot leak in. */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopHelperTarget } from './desktop.ts';
import { writeHelperManifest } from './helperManifest.ts';
import {
  verifiedDownload,
  readNodeRuntimeVersion,
  sha256,
} from './nodeRuntime.ts';

// Official https://nodejs.org/dist/v26.13.1/SHASUMS256.txt. An update must
// include the checksums AND the Node license in third-party-notices/node.txt.
const downloads = {
  win32: {
    x64: 'f5109dc868ec38703ad8f305e0aceece717cb60d4889873f434017af4e96cccb',
    arm64: '00edc356a01d7fe586beebe7519bb1acdff9dd62064ce4cf12ff1ed4a8d1810e',
  },
  linux: {
    x64: '5c063e46bab0fbc1c17cc445d7ff129cbdcd0471be6ed83b6ab864f8143bc864',
    arm64: '89e1853138db51e8b82d3e98ba9c0d3f2956a28e5e55ea1b7e12d25aae92d5dd',
  },
} as const;

export async function prepareLocalMcp(
  repoRoot: string,
  targetPlatform: string = process.platform,
  targetArch: string = process.arch,
) {
  const { platform, arch } = desktopHelperTarget(targetPlatform, targetArch);
  const native = join(repoRoot, 'apps/native');
  const version = await readNodeRuntimeVersion();
  const notices = await readFile(
    join(native, 'third-party-notices/node.txt'),
    'utf8',
  );
  if (!notices.includes(`Version: ${version},`))
    throw new Error('NODE_RUNTIME_LICENSE_VERSION_MISMATCH');
  const source = `target/crystal-mcp/${platform}-${arch}/`;
  const destination = join(native, 'src-tauri', source);
  const windows = platform === 'win32';
  const linux = `node-v${version}-linux-${arch}`;
  const archive = await verifiedDownload(
    join(native, 'src-tauri/target/crystal-mcp/downloads'),
    `https://nodejs.org/dist/v${version}/${windows ? `win-${arch}/node.exe` : `${linux}.tar.xz`}`,
    downloads[platform][arch],
  );
  // Read only the executable from the authenticated archive. No unpacked
  // symlinks, npm tree or global installation enters the bundle.
  const node = windows
    ? archive
    : execFileSync('tar', ['-xJOf', '-', `${linux}/bin/node`], {
        input: archive,
        maxBuffer: 256 * 1024 * 1024,
      });
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  const assets: Record<string, string> = {};
  async function add(name: string, bytes: Buffer, mode: number) {
    await writeFile(join(destination, name), bytes, { mode, flag: 'wx' });
    assets[name] = `sha256:${sha256(bytes)}`;
  }
  await add(windows ? 'node.exe' : 'node', node, 0o755);
  for (const name of ['mcp.mjs', 'mcp-worker.mjs'])
    await add(
      name,
      await readFile(join(repoRoot, 'apps/mcp/dist', name)),
      0o644,
    );
  const { digest } = await writeHelperManifest(destination, {
    protocolVersion: 1,
    targetPlatform: platform,
    targetArch: arch,
    assets,
  });
  return {
    resources: { [source]: 'local-mcp/' },
    env: { CRYSTAL_MCP_MANIFEST_SHA256: digest },
  };
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const bundle = await prepareLocalMcp(
    resolve(scriptPath, '../../../../..'),
    process.argv[2],
    process.argv[3],
  );
  console.log(bundle.env.CRYSTAL_MCP_MANIFEST_SHA256);
}
