import {
  runReleaseStep,
  type ReleasePhase,
  type ReleaseProgressReporter,
} from '../release/releaseProgress.ts';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { ProvisionedMacosAppSigning } from './credentialSigning.ts';
import type { NativeProcessStep } from './native.ts';

export type MacosAppSigning =
  | Readonly<{ kind: 'adhoc' }>
  | Readonly<{ kind: 'development'; identity: string }>
  | Readonly<{ kind: 'developer-id'; identity: string }>;

/**
 * A dev app that never touches the Keychain (`pnpm native:dev`'s fixed account): signed
 * ad hoc, without a provisioning profile or credential entitlements, on any Mac.
 */
export const KEYCHAIN_FREE_DEV_SIGNING = {
  kind: 'adhoc',
  identity: '-',
} as const;

/** Sign inside out: the plugin host before the app that contains it. */
export async function signMacosApp(
  input: Readonly<{
    app: string;
    repoRoot: string;
    signing: ProvisionedMacosAppSigning | typeof KEYCHAIN_FREE_DEV_SIGNING;
    run: (step: NativeProcessStep) => Promise<void>;
    reportProgress?: ReleaseProgressReporter;
  }>,
): Promise<void> {
  const { app, repoRoot, signing } = input;
  const nativeRoot = join(repoRoot, 'apps/native');
  const step = <T>(phase: ReleasePhase, operation: () => T | Promise<T>) =>
    runReleaseStep(phase, operation, input.reportProgress ?? (() => {}));
  const execute = (
    phase: ReleasePhase,
    command: string,
    args: readonly string[],
  ) =>
    step(phase, () =>
      input.run({ command, args, cwd: join(nativeRoot, 'src-tauri') }),
    );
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
  const credentials =
    signing.kind === 'adhoc' ? undefined : signing.credentials;
  try {
    if (credentials) {
      writeFileSync(entitlements, credentials.entitlements);
      await execute('provision-profile', '/bin/cp', [
        credentials.profilePath,
        join(app, 'Contents/embedded.provisionprofile'),
      ]);
    }
    // File-provider metadata in copied bundles prevents signing.
    await execute('clear-attributes', '/usr/bin/xattr', ['-c', '-r', app]);
    await execute('sign-plugin-host', 'codesign', [
      ...signingArgs,
      '--entitlements',
      join(
        repoRoot,
        'packages/plugins/plugin-runtime-native/macos/plugin-host.entitlements',
      ),
      pluginHost,
    ]);
    await execute('sign-app', 'codesign', [
      ...signingArgs,
      ...(credentials ? ['--entitlements', entitlements] : []),
      app,
    ]);
    await execute('verify-plugin-host', 'codesign', [
      '--verify',
      '--strict',
      '--test-requirement',
      '=entitlement["com.apple.security.app-sandbox"] exists',
      pluginHost,
    ]);
    await execute('verify-app', 'codesign', [
      '--verify',
      '--deep',
      '--strict',
      app,
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
