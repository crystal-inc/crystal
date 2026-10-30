import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { MacosAppSigning } from './macosSigning.ts';

const profileSchema = z.object({
  path: z.string(),
  applicationIdentifier: z.string(),
  teamIdentifier: z.string().regex(/^[A-Z0-9]+$/u),
  expiresAt: z.string(),
  platforms: z.array(z.string()),
  certificates: z.array(
    z.object({
      sha1: z.string().regex(/^[A-F0-9]{40}$/u),
      teamIdentifier: z.string().regex(/^[A-Z0-9]+$/u),
    }),
  ),
  provisionedDevices: z.array(z.string()),
  provisionsAllDevices: z.boolean(),
});
export type CredentialSigningProfile = z.infer<typeof profileSchema>;
export type ProvisionedMacosAppSigning = Readonly<{
  kind: 'development' | 'developer-id';
  identity: string;
  credentials: Readonly<{ profilePath: string; entitlements: string }>;
}>;

type SigningRequest = Readonly<{
  identifier: string;
  kind: ProvisionedMacosAppSigning['kind'];
  identities: string;
  deviceId: string;
  now: Date;
  identity?: string;
}>;

/** Authorize the exact app before building or replacing an installed bundle. */
export function authorizeCredentialSigning(
  profile: CredentialSigningProfile,
  request: SigningRequest,
): ProvisionedMacosAppSigning {
  const reject = (reason: string): never => {
    throw new Error(`Crystal credential signing: ${reason}`);
  };
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(request.identifier))
    reject('invalid bundle identifier');
  const appId =
    /^([A-Z0-9]+)\.([a-z0-9-]+(?:\.[a-z0-9-]+)*(?:\.\*)?|\*)$/u.exec(
      profile.applicationIdentifier,
    );
  if (!appId) reject('invalid profile application identifier');
  const prefix = appId![1]!;
  const pattern = appId![2]!;
  const authorized =
    pattern === '*' ||
    (pattern.endsWith('.*')
      ? request.identifier.startsWith(pattern.slice(0, -1))
      : request.identifier === pattern);
  if (!authorized) reject('profile does not authorize this bundle identifier');
  if (!profile.platforms.includes('OSX')) reject('a macOS profile is required');
  const expiresAt = Date.parse(profile.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= request.now.getTime())
    reject('profile is expired or has an invalid expiration date');
  if (
    !profile.provisionsAllDevices &&
    !profile.provisionedDevices.includes(request.deviceId)
  )
    reject('profile does not authorize this Mac');
  const identityPrefix =
    request.kind === 'development'
      ? 'Apple Development:'
      : 'Developer ID Application:';
  const identities = [
    ...request.identities.matchAll(/\b([A-F0-9]{40})\s+"([^"\n]+)"/gu),
  ].filter(
    ([, fingerprint, name]) =>
      profile.certificates.some(
        (certificate) =>
          certificate.sha1 === fingerprint &&
          certificate.teamIdentifier === profile.teamIdentifier,
      ) &&
      name?.startsWith(identityPrefix) &&
      (!request.identity ||
        request.identity === fingerprint ||
        request.identity === name),
  );
  if (identities.length !== 1)
    reject(
      `one valid ${identityPrefix} identity matching the profile is required`,
    );
  return {
    kind: request.kind,
    identity: identities[0]![1]!,
    credentials: {
      profilePath: profile.path,
      // The application identifier itself is the private default access group.
      entitlements: `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>com.apple.application-identifier</key><string>${prefix}.${request.identifier}</string><key>com.apple.developer.team-identifier</key><string>${profile.teamIdentifier}</string></dict></plist>\n`,
    },
  };
}

/** Profile metadata only: no credential values or private keys are read. */
export function resolveCredentialSigning(
  input: Readonly<{
    identifier: string;
    signing?: MacosAppSigning;
    env: Readonly<Record<string, string | undefined>>;
    identities?: () => string;
  }>,
): ProvisionedMacosAppSigning {
  if (input.signing?.kind === 'adhoc')
    throw new Error(
      'Data Protection Keychain requires Apple signing; ad-hoc apps cannot persist a session',
    );
  const kind = input.signing?.kind ?? 'development';
  const explicit = input.env.APPLE_PROVISIONING_PROFILE;
  const directories = [
    join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles'),
    join(homedir(), 'Library/MobileDevice/Provisioning Profiles'),
  ];
  const paths = explicit
    ? [explicit]
    : directories.flatMap((directory) =>
        existsSync(directory)
          ? readdirSync(directory)
              .filter((name) =>
                /\.(?:provisionprofile|mobileprovision)$/u.test(name),
              )
              .map((name) => join(directory, name))
          : [],
      );
  if (!paths.length)
    throw new Error(
      'Install a macOS provisioning profile for Crystal or set APPLE_PROVISIONING_PROFILE before building',
    );
  const identities = (
    input.identities ??
    (() =>
      execFileSync(
        '/usr/bin/security',
        ['find-identity', '-v', '-p', 'codesigning'],
        { encoding: 'utf8' },
      ))
  )();
  const hardware = JSON.parse(
    execFileSync('/usr/sbin/system_profiler', ['SPHardwareDataType', '-json'], {
      encoding: 'utf8',
    }),
  );
  const deviceId = z
    .string()
    .min(1)
    .parse(
      hardware.SPHardwareDataType?.[0]?.provisioning_UDID ??
        hardware.SPHardwareDataType?.[0]?.platform_UUID,
    );
  const helper = fileURLToPath(
    new URL('./macos/read-provisioning-profile.swift', import.meta.url),
  );
  const candidates: ProvisionedMacosAppSigning[] = [];
  for (const path of paths.map((path) => resolve(path))) {
    try {
      const profile = profileSchema.parse(
        JSON.parse(
          execFileSync('swift', [helper, path], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          }),
        ),
      );
      candidates.push(
        authorizeCredentialSigning(profile, {
          identifier: input.identifier,
          kind,
          identities,
          deviceId,
          now: new Date(),
          identity: input.signing?.identity ?? input.env.APPLE_SIGNING_IDENTITY,
        }),
      );
    } catch (error) {
      if (explicit) throw error;
      // Ignore unrelated installed profiles, but never pick an arbitrary match.
    }
  }
  if (candidates.length !== 1)
    throw new Error(
      'Set APPLE_PROVISIONING_PROFILE to one valid macOS profile authorizing this Crystal bundle and signing identity',
    );
  return candidates[0]!;
}
