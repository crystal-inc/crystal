import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

export const macosArchitectures = ['aarch64', 'x86_64'] as const;
export const releaseVersionSchema = z
  .string()
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u)
  .refine((value) => value.trim() === value);
export const commitSchema = z
  .string()
  .length(40)
  .regex(/^[a-f0-9]{40}$/u);
export const buildMetadataSchema = z.object({
  version: releaseVersionSchema,
  architecture: z.enum(macosArchitectures),
  commit: commitSchema,
  appSigning: z.enum(['adhoc', 'developer-id']),
  updaterSigning: z.enum(['unsigned', 'signed']),
});
export type BuildMetadata = Readonly<z.infer<typeof buildMetadataSchema>>;
export type MacosReleaseArchitecture = BuildMetadata['architecture'];
export type ReleaseInstallationPolicy = Readonly<{ kind: 'automatic' }>;
export type ReleaseSource = Readonly<{ kind: 'static-http'; baseUrl: string }>;

export function requireReleaseVersion(value: string): string {
  const result = releaseVersionSchema.safeParse(value);
  if (!result.success) {
    throw new Error(
      'Release version must be a stable SemVer, for example 0.1.0',
    );
  }
  return result.data;
}

export function requireUpdaterBuild(
  value: unknown,
  expected: Pick<BuildMetadata, 'version' | 'architecture' | 'commit'>,
): BuildMetadata {
  const result = buildMetadataSchema
    .extend({
      version: z.literal(expected.version),
      architecture: z.literal(expected.architecture),
      commit: z.literal(expected.commit),
      updaterSigning: z.literal('signed'),
    })
    .safeParse(value);
  if (!result.success) {
    throw new Error(
      `Updater build metadata is invalid for ${expected.architecture}`,
    );
  }
  return result.data;
}

export function releaseFileNames(
  version: string,
  arch: MacosReleaseArchitecture,
) {
  const stem = `Crystal_${requireReleaseVersion(version)}_darwin-${arch}`;
  return { installer: `${stem}.dmg`, updater: `${stem}.app.tar.gz` };
}

interface ReleasePlatform {
  readonly installerUrl: string;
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
  ) {
    throw new Error(
      'Release storage must have an HTTPS base URL without credentials, query or fragment',
    );
  }
  const platforms: Record<string, ReleasePlatform> = {};
  for (const arch of macosArchitectures) {
    const { installer, updater } = releaseFileNames(version, arch);
    const [bytes, signature, installerBytes] = await Promise.all([
      readFile(join(directory, updater)),
      readFile(join(directory, `${updater}.sig`), 'utf8'),
      readFile(join(directory, installer)),
    ]);
    if (!bytes.length || !installerBytes.length || !signature.trim()) {
      throw new Error(`Release artifacts are incomplete for ${arch}`);
    }
    platforms[`darwin-${arch}`] = {
      installerUrl: new URL(installer, `${baseUrl.href.replace(/\/$/u, '')}/`)
        .href,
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
