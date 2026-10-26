import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { ProvisionedMacosAppSigning } from './credentialSigning';
import type { NativeProcessStep } from './native.ts';
import { refreshLocalAiManifest } from './localAi.ts';

export type MacosAppSigning =
  | Readonly<{ kind: 'adhoc' }>
  | Readonly<{ kind: 'development'; identity: string }>
  | Readonly<{ kind: 'developer-id'; identity: string }>;

/** Sign inside out; the manifest must describe Node's final signed bytes. */
export async function signMacosApp(
  input: Readonly<{
    app: string;
    repoRoot: string;
    signing: ProvisionedMacosAppSigning;
    run: (step: NativeProcessStep) => Promise<void>;
    refreshManifest?: (app: string) => Promise<void>;
  }>,
): Promise<void> {
  const { app, repoRoot, signing } = input;
  const nativeRoot = join(repoRoot, 'apps/native');
  const execute = (command: string, args: readonly string[]) =>
    input.run({ command, args, cwd: join(nativeRoot, 'src-tauri') });
  const identity = signing.identity;
  const signingArgs = [
    '--force',
    '--sign',
    identity,
    ...(signing.kind === 'developer-id'
      ? ['--options', 'runtime', '--timestamp']
      : []),
  ];
  const pluginHost = join(app, 'Contents/XPCServices/CrystalPluginHost.xpc');
  const directory = mkdtempSync(join(tmpdir(), 'crystal-credential-signing-'));
  const entitlements = join(directory, 'credentials.plist');
  try {
    writeFileSync(entitlements, signing.credentials.entitlements);
    await execute('/bin/cp', [
      signing.credentials.profilePath,
      join(app, 'Contents/embedded.provisionprofile'),
    ]);
    // File-provider metadata in copied bundles prevents signing.
    await execute('/usr/bin/xattr', ['-c', '-r', app]);
    await execute('codesign', [
      ...signingArgs,
      '--entitlements',
      join(
        repoRoot,
        'packages/plugins/plugin-runtime-native/macos/plugin-host.entitlements',
      ),
      pluginHost,
    ]);
    await execute('codesign', [
      ...signingArgs,
      ...(signing.kind === 'developer-id'
        ? [
            '--entitlements',
            join(nativeRoot, 'src-tauri/entitlements/node.plist'),
          ]
        : []),
      join(app, 'Contents/Resources/local-ai/bin/node'),
    ]);
    await (input.refreshManifest ?? refreshLocalAiManifest)(app);
    await execute('codesign', [
      ...signingArgs,
      '--entitlements',
      entitlements,
      app,
    ]);
    await execute('codesign', [
      '--verify',
      '--strict',
      '--test-requirement',
      '=entitlement["com.apple.security.app-sandbox"] exists',
      pluginHost,
    ]);
    await execute('codesign', ['--verify', '--deep', '--strict', app]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
