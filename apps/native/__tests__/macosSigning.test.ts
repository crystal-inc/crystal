import { expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { signMacosApp } from '../scripts/build/macosSigning';
import type { ProvisionedMacosAppSigning } from '../scripts/build/credentialSigning';

const credentials = {
  profilePath: '/profiles/crystal.provisionprofile',
  entitlements: '<plist><dict/></plist>',
};

it.each<ProvisionedMacosAppSigning>([
  { kind: 'development', identity: 'Apple Development: Crystal', credentials },
  {
    kind: 'developer-id',
    identity: 'Developer ID Application: Crystal',
    credentials,
  },
])(
  'updates the Node digest between nested signing and the containing app ($kind)',
  async (signing) => {
    const app = '/tmp/Crystal.app';
    const operations: string[] = [];
    let credentialsFile: string | undefined;
    let embeddedProfile = false;
    await signMacosApp({
      app,
      repoRoot: '/workspace/crystal',
      signing,
      run: async (step) => {
        if (step.command === '/bin/cp') {
          expect(step.args).toEqual([
            credentials.profilePath,
            `${app}/Contents/embedded.provisionprofile`,
          ]);
          embeddedProfile = true;
        }
        if (step.command === 'codesign' && step.args.includes('--sign')) {
          const target = step.args.at(-1)!;
          operations.push(target);
          const entitlementIndex = step.args.indexOf('--entitlements');
          if (target === app) {
            expect(embeddedProfile).toBe(true);
            expect(entitlementIndex).toBeGreaterThan(-1);
            credentialsFile = step.args[entitlementIndex + 1];
            expect(readFileSync(credentialsFile, 'utf8')).toBe(
              credentials.entitlements,
            );
          } else if (entitlementIndex >= 0) {
            expect(step.args[entitlementIndex + 1]).not.toContain(
              '/credentials.plist',
            );
          }
          expect(step.args.includes('--options')).toBe(
            signing.kind === 'developer-id',
          );
        }
      },
      refreshManifest: async (bundle) => {
        expect(bundle).toBe(app);
        operations.push('refresh');
      },
    });
    expect(credentialsFile).toBeDefined();
    expect(existsSync(credentialsFile!)).toBe(false);
    expect(operations).toEqual([
      `${app}/Contents/XPCServices/CrystalPluginHost.xpc`,
      `${app}/Contents/Resources/local-ai/bin/node`,
      'refresh',
      app,
    ]);
  },
);

it('stops before signing the containing app when its runtime digest cannot be refreshed', async () => {
  const signed: string[] = [];
  await expect(
    signMacosApp({
      app: '/tmp/Crystal.app',
      repoRoot: '/workspace/crystal',
      signing: {
        kind: 'development',
        identity: 'Apple Development: Crystal',
        credentials,
      },
      run: async (step) => {
        if (step.args.includes('--sign')) signed.push(step.args.at(-1)!);
      },
      refreshManifest: async () => {
        throw new Error('invalid manifest');
      },
    }),
  ).rejects.toThrow('invalid manifest');
  expect(signed).not.toContain('/tmp/Crystal.app');
});
