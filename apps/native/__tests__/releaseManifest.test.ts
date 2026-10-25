import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  createReleaseManifest,
  releaseFileNames,
  requireReleaseVersion,
  requireUpdaterBuild,
} from '../scripts/release/releaseManifest';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function artifacts() {
  const directory = await mkdtemp(join(tmpdir(), 'crystal-release-test-'));
  directories.push(directory);
  for (const arch of ['aarch64', 'x86_64'] as const) {
    const names = releaseFileNames('1.2.3', arch);
    await writeFile(join(directory, names.installer), `installer-${arch}`);
    await writeFile(join(directory, names.updater), `package-${arch}`);
    await writeFile(
      join(directory, `${names.updater}.sig`),
      `signature-${arch}\n`,
    );
  }
  return directory;
}

it('produces complete metadata for both architectures with signatures and hashes', async () => {
  const directory = await artifacts();
  const manifest = await createReleaseManifest(directory, '1.2.3', {
    kind: 'static-http',
    baseUrl:
      'https://github.com/crystal-inc/crystal-releases/releases/download/v1.2.3',
  });
  expect(manifest.installationPolicy).toEqual({ kind: 'automatic' });
  expect(manifest.schemaVersion).toBe(1);
  expect(Object.keys(manifest.platforms).sort()).toEqual([
    'darwin-aarch64',
    'darwin-x86_64',
  ]);
  expect(manifest.platforms['darwin-aarch64']).toEqual({
    url: 'https://github.com/crystal-inc/crystal-releases/releases/download/v1.2.3/Crystal_1.2.3_darwin-aarch64.app.tar.gz',
    installerUrl:
      'https://github.com/crystal-inc/crystal-releases/releases/download/v1.2.3/Crystal_1.2.3_darwin-aarch64.dmg',
    signature: 'signature-aarch64',
    sha256: createHash('sha256').update('package-aarch64').digest('hex'),
    size: Buffer.byteLength('package-aarch64'),
  });
  expect(
    JSON.parse(await readFile(join(directory, 'latest.json'), 'utf8')),
  ).toEqual(manifest);
});

it('uses the same manifest format with a different HTTPS storage origin', async () => {
  const directory = await artifacts();
  const manifest = await createReleaseManifest(directory, '1.2.3', {
    kind: 'static-http',
    baseUrl: 'https://downloads.example.com/crystal/1.2.3/',
  });
  expect(manifest.platforms['darwin-x86_64']?.url).toBe(
    'https://downloads.example.com/crystal/1.2.3/Crystal_1.2.3_darwin-x86_64.app.tar.gz',
  );
});

it('refuses to publish an update when either architecture lacks a signature', async () => {
  const directory = await artifacts();
  await writeFile(
    join(directory, 'Crystal_1.2.3_darwin-x86_64.app.tar.gz.sig'),
    ' \n',
  );
  await expect(
    createReleaseManifest(directory, '1.2.3', {
      kind: 'static-http',
      baseUrl: 'https://downloads.example.com/1.2.3',
    }),
  ).rejects.toThrow('incomplete');
  await expect(readFile(join(directory, 'latest.json'))).rejects.toThrow();
});

it.each([
  'http://downloads.example.com',
  'https://user:password@example.com',
  'https://example.com?token=x',
  'https://example.com#fragment',
])('rejects unsafe storage URLs: %s', async (baseUrl) => {
  await expect(
    createReleaseManifest(await artifacts(), '1.2.3', {
      kind: 'static-http',
      baseUrl,
    }),
  ).rejects.toThrow('HTTPS base URL');
});

it.each(['v1.2.3', '1.2', '01.2.3', '1.2.3-beta.1', '1.2.3/path', '1.2.3\n'])(
  'rejects invalid or unsupported release versions: %s',
  (version) => {
    expect(() => requireReleaseVersion(version)).toThrow('stable SemVer');
  },
);

const expectedBuild = {
  version: '1.2.3',
  architecture: 'aarch64' as const,
  commit: 'a'.repeat(40),
};
const updaterBuild = {
  ...expectedBuild,
  appSigning: 'adhoc',
  updaterSigning: 'signed',
};

it('accepts an authenticated updater independently of the Apple certificate', () => {
  expect(requireUpdaterBuild(updaterBuild, expectedBuild)).toEqual(
    updaterBuild,
  );
  expect(
    requireUpdaterBuild(
      { ...updaterBuild, appSigning: 'developer-id' },
      expectedBuild,
    ).appSigning,
  ).toBe('developer-id');
});

it.each([
  null,
  [],
  {},
  { ...updaterBuild, version: '1.2.4' },
  { ...updaterBuild, architecture: 'x86_64' },
  { ...updaterBuild, commit: 'b'.repeat(40) },
  { ...updaterBuild, updaterSigning: 'unsigned' },
  { ...updaterBuild, appSigning: 'unknown' },
])('rejects mismatched or unauthenticated build metadata %#', (metadata) => {
  expect(() => requireUpdaterBuild(metadata, expectedBuild)).toThrow(
    'metadata is invalid',
  );
});
