import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type ReleaseInstallationPolicy = Readonly<{ kind: 'automatic' }>;
export type ReleaseSource = Readonly<{ kind: 'static-http'; baseUrl: string }>;
export type MacosReleaseArchitecture = 'aarch64' | 'x86_64';

export function requireReleaseVersion(value: string): string {
  // Stable releases only. Prerelease channels are not part of this pipeline.
  if (
    value.trim() !== value ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(value)
  )
    throw new Error(
      'Release version must be a stable SemVer, for example 0.1.0',
    );
  return value;
}

export function releaseFileNames(
  version: string,
  arch: MacosReleaseArchitecture,
) {
  requireReleaseVersion(version);
  const stem = `Crystal_${version}_darwin-${arch}`;
  return { installer: `${stem}.dmg`, updater: `${stem}.app.tar.gz` };
}

interface ReleasePlatform {
  readonly url: string;
  readonly signature: string;
  readonly sha256: string;
  readonly size: number;
}

export interface NativeReleaseManifest {
  readonly schemaVersion: 1;
  readonly version: string;
  readonly installationPolicy: ReleaseInstallationPolicy;
  readonly platforms: Readonly<Record<string, ReleasePlatform>>;
}

export async function createReleaseManifest(
  directory: string,
  version: string,
  source: ReleaseSource,
): Promise<NativeReleaseManifest> {
  requireReleaseVersion(version);
  const baseUrl = new URL(source.baseUrl);
  if (
    baseUrl.protocol !== 'https:' ||
    baseUrl.username ||
    baseUrl.password ||
    baseUrl.search ||
    baseUrl.hash
  )
    throw new Error(
      'Release storage must have an HTTPS base URL without credentials, query or fragment',
    );
  const platforms: Record<string, ReleasePlatform> = {};
  for (const arch of ['aarch64', 'x86_64'] as const) {
    const { installer, updater } = releaseFileNames(version, arch);
    const [bytes, signature, installerBytes] = await Promise.all([
      readFile(join(directory, updater)),
      readFile(join(directory, `${updater}.sig`), 'utf8'),
      readFile(join(directory, installer)),
    ]);
    if (!bytes.length || !installerBytes.length || !signature.trim())
      throw new Error(`Release artifacts are incomplete for ${arch}`);
    platforms[`darwin-${arch}`] = {
      url: new URL(updater, `${baseUrl.href.replace(/\/$/u, '')}/`).href,
      signature: signature.trim(),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    };
  }
  const manifest: NativeReleaseManifest = {
    schemaVersion: 1,
    version,
    installationPolicy: { kind: 'automatic' },
    platforms,
  };
  await writeFile(
    join(directory, 'latest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  return manifest;
}
