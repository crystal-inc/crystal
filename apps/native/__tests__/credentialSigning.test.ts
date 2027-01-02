import { describe, expect, it } from 'vitest';
import {
  authorizeCredentialSigning,
  resolveCredentialSigning,
  type CredentialSigningProfile,
} from '../scripts/build/credentialSigning';

const profile: CredentialSigningProfile = {
  path: '/profiles/crystal.provisionprofile',
  applicationIdentifier: 'PREFIX.com.crystal.design.dev.*',
  teamIdentifier: 'TEAM',
  expiresAt: '2030-01-01T00:00:00Z',
  platforms: ['OSX'],
  certificates: [{ sha1: 'A'.repeat(40), teamIdentifier: 'TEAM' }],
  provisionedDevices: ['THIS-MAC'],
  provisionsAllDevices: false,
};
const request = {
  identifier: 'com.crystal.design.dev.s1',
  kind: 'development' as const,
  identities: `1) ${'A'.repeat(40)} "Apple Development: Developer (TEAM)"`,
  deviceId: 'THIS-MAC',
  now: new Date('2026-10-26T00:00:00Z'),
};

describe('credential signing authorization', () => {
  it('uses the profile prefix and exact app ID for a private credential group', () => {
    const signing = authorizeCredentialSigning(profile, request);
    expect(signing.identity).toBe('A'.repeat(40));
    expect(signing.credentials.profilePath).toBe(profile.path);
    expect(signing.credentials.entitlements).toContain(
      'PREFIX.com.crystal.design.dev.s1',
    );
    expect(signing.credentials.entitlements).toContain('<string>TEAM</string>');
    expect(signing.credentials.entitlements).not.toContain(
      'keychain-access-groups',
    );
    expect(signing.credentials.entitlements).not.toContain('*');
  });

  it('authorizes the profile certificate when its display name contains a team member ID', () => {
    const signing = authorizeCredentialSigning(profile, {
      ...request,
      identities: `1) ${'A'.repeat(40)} "Apple Development: Developer (MEMBER)"`,
    });
    expect(signing.identity).toBe('A'.repeat(40));
    expect(signing.credentials.entitlements).toContain('<string>TEAM</string>');
  });

  it.each([
    ['expired', { expiresAt: '2026-01-01T00:00:00Z' }],
    ['invalid expiry', { expiresAt: 'not-a-date' }],
    ['wrong platform', { platforms: ['iOS'] }],
    ['different app', { applicationIdentifier: 'PREFIX.com.other.*' }],
    ['not a bundle wildcard', { applicationIdentifier: 'PREFIX.com.crystal*' }],
    ['unregistered Mac', { provisionedDevices: ['OTHER-MAC'] }],
    [
      'wrong certificate',
      { certificates: [{ sha1: 'B'.repeat(40), teamIdentifier: 'TEAM' }] },
    ],
    [
      'certificate from another team',
      { certificates: [{ sha1: 'A'.repeat(40), teamIdentifier: 'OTHERTEAM' }] },
    ],
    ['wrong team', { teamIdentifier: 'OTHERTEAM' }],
  ])('rejects %s before replacing the installed app', (_, replacement) => {
    expect(() =>
      authorizeCredentialSigning({ ...profile, ...replacement }, request),
    ).toThrow();
  });

  it('does not use a self-signed identity even if its certificate is in the profile', () => {
    expect(() =>
      authorizeCredentialSigning(profile, {
        ...request,
        identities: `1) ${'A'.repeat(40)} "Crystal Local Development"`,
      }),
    ).toThrow(/Apple Development/);
  });

  it.each(['com.crystal.design', 'com.crystal.design.preview'])(
    'requires a profile that authorizes the exact distribution app ID %s',
    (identifier) => {
      const distribution = {
        ...profile,
        applicationIdentifier: `PREFIX.${identifier}`,
        provisionedDevices: [],
        provisionsAllDevices: true,
      };
      const signingRequest = {
        ...request,
        identifier,
        kind: 'developer-id' as const,
        identities: `1) ${'A'.repeat(40)} "Developer ID Application: Crystal (TEAM)"`,
      };
      const signing = authorizeCredentialSigning(distribution, signingRequest);
      expect(signing.kind).toBe('developer-id');
      expect(signing.credentials.entitlements).toContain(
        `<string>PREFIX.${identifier}</string>`,
      );
      const otherIdentifier =
        identifier === 'com.crystal.design'
          ? 'com.crystal.design.preview'
          : 'com.crystal.design';
      expect(() =>
        authorizeCredentialSigning(distribution, {
          ...signingRequest,
          identifier: otherIdentifier,
        }),
      ).toThrow('does not authorize this bundle identifier');
    },
  );
});

it('keeps a concrete private app ID when an Apple team profile authorizes all bundle IDs', () => {
  const signing = authorizeCredentialSigning(
    { ...profile, applicationIdentifier: 'PREFIX.*' },
    request,
  );
  expect(signing.credentials.entitlements).toContain(
    'PREFIX.com.crystal.design.dev.s1',
  );
  expect(signing.credentials.entitlements).not.toContain('*');
});

it('rejects ambiguous signing identities unless one is explicitly selected', () => {
  const input = {
    ...request,
    identities: `${request.identities}\n2) ${'B'.repeat(40)} "Apple Development: Other (TEAM)"`,
  };
  const multiple = {
    ...profile,
    certificates: [
      { sha1: 'A'.repeat(40), teamIdentifier: 'TEAM' },
      { sha1: 'B'.repeat(40), teamIdentifier: 'TEAM' },
    ],
  };
  expect(() => authorizeCredentialSigning(multiple, input)).toThrow(
    /one valid/,
  );
  expect(
    authorizeCredentialSigning(multiple, { ...input, identity: 'B'.repeat(40) })
      .identity,
  ).toBe('B'.repeat(40));
});

it('rejects ad-hoc session storage before looking for profiles or touching Keychain', () => {
  expect(() =>
    resolveCredentialSigning({
      identifier: request.identifier,
      signing: { kind: 'adhoc' },
      env: {},
    }),
  ).toThrow(/requires Apple signing/);
});
