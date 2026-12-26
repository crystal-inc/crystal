import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stageRegistryPackage } from '../desktopNpm.ts';
import { catalogArchitecture, sha256, type NodeArch } from '../nodeRuntime.ts';

// Update only from a manifest with a valid detached signature by Anthropic's
// release key 31DD DE24 DDFA B679 F42D 7BD2 BAA9 29FF 1A7E CACE.
import claudeRelease from './claude-release.json' with { type: 'json' };

type Platform = 'win32' | 'linux';

/** Check the target without running a provisioned CLI on the build host.
 * The packager is responsible for its provenance and distribution rights. */
function matchesTarget(bytes: Buffer, platform: Platform, arch: NodeArch) {
  if (bytes.length < 64) return false;
  if (platform === 'win32') {
    // DOS header -> PE signature, COFF machine and characteristics, PE32+.
    const pe = bytes.readUInt32LE(0x3c);
    return (
      bytes.readUInt16LE(0) === 0x5a4d &&
      pe >= 64 &&
      pe + 26 <= bytes.length &&
      bytes.readUInt32LE(pe) === 0x4550 &&
      bytes.readUInt16LE(pe + 4) === (arch === 'arm64' ? 0xaa64 : 0x8664) &&
      (bytes.readUInt16LE(pe + 22) & 0x2002) === 0x0002 &&
      bytes.readUInt16LE(pe + 24) === 0x20b
    );
  }
  // ELF64 little-endian executable or PIE with a nonzero entry point.
  return (
    bytes.readUInt32BE(0) === 0x7f454c46 &&
    bytes[4] === 2 &&
    bytes[5] === 1 &&
    [2, 3].includes(bytes.readUInt16LE(16)) &&
    bytes.readUInt16LE(18) === (arch === 'arm64' ? 183 : 62) &&
    bytes.readBigUInt64LE(24) !== 0n
  );
}

// @openai/codex platform archives from npm. Recheck the upstream SHA-512,
// layout, executable set and licenses together when advancing this pin.
const codexVersion = '0.161.0';
const codexArchives = {
  win32: {
    x64: '6499cb5c0ea47a0c9fbe03042e6394a77943ab6b2f5c1de3b455aa14a4740ad4',
    arm64: '89a7166731edcd6d514c62ee8896de1c3e6efd3e3c41f1722a581f23561f0440',
  },
  linux: {
    x64: 'd50e02c2755be551b576527b2b13c6b6a4af3340149afdf792d5491e5d899978',
    arm64: 'afb97c576fdcde591cbe807a464f7e7cf36d9470aedc0ff0d2bc89eac3d513c8',
  },
} as const;

async function stageCodex(
  destination: string,
  platform: Platform,
  arch: NodeArch,
) {
  const windows = platform === 'win32';
  const suffix = windows ? '.exe' : '';
  const target = `${catalogArchitecture(arch)}-${windows ? 'pc-windows-msvc' : 'unknown-linux-musl'}`;
  const root = join(destination, 'providers', 'codex');
  const programs = [
    `bin/codex${suffix}`,
    `bin/codex-code-mode-host${suffix}`,
    `codex-path/rg${suffix}`,
    ...(windows
      ? [
          'codex-resources/codex-command-runner.exe',
          'codex-resources/codex-windows-sandbox-setup.exe',
        ]
      : ['codex-resources/bwrap', 'codex-resources/zsh/bin/zsh']),
  ];
  // Keep the relative layout required for code mode and sandboxing. The optional
  // voice runtime and its separate redistribution terms are outside this bundle.
  await stageRegistryPackage(destination, {
    root,
    archive: `@openai/codex/-/codex-${codexVersion}-${platform}-${arch}.tgz`,
    digest: codexArchives[platform][arch],
    selection: {
      prefix: `package/vendor/${target}`,
      files: ['codex-package.json', ...programs],
    },
  });
  const metadata = JSON.parse(
    await readFile(join(root, 'codex-package.json'), 'utf8'),
  );
  if (
    metadata.layoutVersion !== 1 ||
    metadata.version !== codexVersion ||
    metadata.target !== target ||
    metadata.entrypoint !== programs[0]
  )
    throw new Error('CODEX_PACKAGE_INCOMPATIBLE');
  for (const program of programs)
    await verifyExecutable(join(root, program), platform, arch);
  const notices = join(root, 'notices');
  await mkdir(notices);
  // The npm archives only ship notices for the excluded voice runtime.
  // Linux also bundles bwrap and zsh. Provide corresponding bwrap sources
  // alongside Linux releases, in addition to the license texts below.
  for (const name of windows ? ['NOTICE'] : ['NOTICE', 'NOTICE-linux.txt'])
    await copyFile(
      new URL(`./codex-notices/${name}`, import.meta.url),
      join(notices, name),
    );
}

async function verifyExecutable(
  path: string,
  platform: Platform,
  arch: NodeArch,
) {
  const bytes = await readFile(path);
  if (!matchesTarget(bytes, platform, arch))
    throw new Error(`Expected a ${platform}-${arch} executable for ${path}.`);
  if (platform === 'linux') await chmod(path, 0o755);
  return bytes;
}

export async function stageDesktopProviders(
  destination: string,
  platform: Platform,
  arch: NodeArch,
  env: Readonly<Record<string, string | undefined>>,
) {
  if (env.CRYSTAL_BUNDLE_CODEX === '1' && !env.CRYSTAL_CODEX_BINARY)
    await stageCodex(destination, platform, arch);
  const directory = join(destination, 'providers');
  // Running Claude in a product requires the operator's agreement with
  // Anthropic. Discovery is an explicit build choice and ships no Claude code.
  const target = claudeRelease.platforms[`${platform}-${arch}`];
  if (env.CRYSTAL_USE_INSTALLED_CLAUDE === '1' && !env.CRYSTAL_CLAUDE_BINARY) {
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'claude-installed.json'),
      JSON.stringify({
        version: claudeRelease.version,
        source: claudeRelease.source,
        license: claudeRelease.license,
        ...target,
      }),
      { flag: 'wx' },
    );
  }
  for (const [name, source] of [
    ['codex', env.CRYSTAL_CODEX_BINARY],
    ['claude', env.CRYSTAL_CLAUDE_BINARY],
  ] as const) {
    if (!source) continue;
    await mkdir(directory, { recursive: true });
    const path = join(directory, platform === 'win32' ? `${name}.exe` : name);
    await copyFile(source, path, constants.COPYFILE_EXCL);
    const bytes = await verifyExecutable(path, platform, arch);
    if (name === 'claude') {
      if (bytes.length !== target.size || sha256(bytes) !== target.checksum)
        throw new Error(
          `Expected the unmodified Claude Code ${claudeRelease.version} release for ${platform}-${arch}.`,
        );
      await writeFile(
        join(directory, 'claude-release.json'),
        JSON.stringify(claudeRelease),
        { flag: 'wx' },
      );
    }
  }
}
