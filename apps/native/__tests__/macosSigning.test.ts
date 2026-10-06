import { expect, it } from 'vitest';
import {
  signMacosApp,
  type MacosAppSigning,
} from '../scripts/build/macosSigning';

it.each<MacosAppSigning>([
  { kind: 'adhoc' },
  { kind: 'development', identity: 'Crystal Local Development' },
  { kind: 'developer-id', identity: 'Developer ID Application: Crystal' },
])(
  'updates the Node digest between nested signing and the containing app ($kind)',
  async (signing) => {
    const app = '/tmp/Crystal.app';
    const operations: string[] = [];
    await signMacosApp({
      app,
      repoRoot: '/workspace/crystal',
      signing,
      run: async (step) => {
        if (step.command === 'codesign' && step.args.includes('--sign')) {
          operations.push(step.args.at(-1)!);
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
      signing: { kind: 'adhoc' },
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

it('does not sign or refresh an absent runtime in hosted development mode', async () => {
  await signMacosApp({
    app: '/tmp/Crystal.app',
    repoRoot: '/workspace/crystal',
    signing: { kind: 'adhoc' },
    includeLocalAi: false,
    run: async (step) => {
      expect(step.args.join(' ')).not.toContain('local-ai');
    },
    refreshManifest: async () => {
      throw new Error('must not refresh absent runtime');
    },
  });
});
