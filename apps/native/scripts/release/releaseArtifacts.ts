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

export function requireReleaseVersion(value: string): string {
  const result = releaseVersionSchema.safeParse(value);
  if (!result.success) {
    throw new Error(
      'Release version must be a stable SemVer, for example 0.1.0',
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

export const previewApp = {
  productName: 'Crystal Preview',
  identifier: 'com.crystal.design.preview',
  authScheme: 'crystal-auth-dev-preview',
} as const;

export function previewInstallerFileName(
  version: string,
  arch: MacosReleaseArchitecture,
) {
  return `Crystal_Preview_${requireReleaseVersion(version)}_darwin-${arch}.dmg`;
}
