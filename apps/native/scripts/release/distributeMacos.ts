import { runReleaseStep, type ReleasePhase } from './releaseProgress.ts';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plistStringValue } from '../build/macos/plist.ts';
import { buildMacosDmg } from './buildMacosDmg.ts';
import { decisionIdentity, macosBuildVersion } from './decisionIdentity.ts';
import { signUpdaterArchive } from './updaterSigning.ts';
import { createMacosUpdaterArchive } from './createMacosUpdaterArchive.ts';
import { notarizeAndStapleMacosArtifact } from './notarizeMacosArtifact.ts';
import {
  runNativeLifecycle,
  runNativeProcess as run,
} from '../build/native.ts';
import type { MacosAppSigning } from '../build/macosSigning.ts';
import { verifyPublishedNodeRuntime } from '../build/nodeRuntime.ts';
import { z } from 'zod';
import {
  previewApp,
  previewInstallerFileName,
  releaseFileNames,
  requireReleaseVersion,
  type MacosReleaseArchitecture,
  buildMetadataSchema,
  commitSchema,
} from './releaseArtifacts.ts';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing release configuration: ${name}`);
  return value;
}

export const packagingOptionsSchema = z.object({
  appSigning: z.enum(['adhoc', 'developer-id']).default('adhoc'),
  updaterSigning: z.enum(['unsigned', 'signed']).default('unsigned'),
});
export type PackagingOptions = z.infer<typeof packagingOptionsSchema>;

function appSigningConfiguration(
  kind: PackagingOptions['appSigning'],
): MacosAppSigning {
  switch (kind) {
    case 'adhoc':
      return { kind };
    case 'developer-id': {
      const identity = requiredEnv('APPLE_SIGNING_IDENTITY');
      if (!identity.startsWith('Developer ID Application:'))
        throw new Error('A Developer ID Application identity is required');
      for (const name of ['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID'])
        requiredEnv(name);
      return { kind, identity };
    }
  }
}

function assertPreviewPlist(path: string) {
  // Check every registered scheme. A second handler could steal production sign-ins.
  const plist = JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], {
      encoding: 'utf8',
    }),
  );
  const result = z
    .object({
      CFBundleName: z.literal(previewApp.productName),
      CFBundleDisplayName: z.literal(previewApp.productName),
      CFBundleURLTypes: z.tuple([
        z.object({
          CFBundleURLSchemes: z.tuple([z.literal(previewApp.authScheme)]),
        }),
      ]),
    })
    .safeParse(plist);
  if (!result.success)
    throw new Error('Unexpected Preview name or URL registration');
}

export async function distributeMacos(
  options: PackagingOptions,
): Promise<void> {
  if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch))
    throw new Error('macOS release must be built on a matching macOS runner');
  const version = requireReleaseVersion(requiredEnv('CRYSTAL_RELEASE_VERSION'));
  const variant = z
    .literal('preview')
    .optional()
    .parse(process.env.CRYSTAL_RELEASE_VARIANT);
  const identity = decisionIdentity(process.env);
  if (
    variant === 'preview' &&
    (options.appSigning !== 'developer-id' ||
      options.updaterSigning !== 'unsigned' ||
      identity ||
      process.env.CRYSTAL_RELEASE_DECISION_PRIVATE_KEY ||
      process.env.TAURI_SIGNING_PRIVATE_KEY ||
      process.env.TAURI_SIGNING_PRIVATE_KEY_PATH ||
      process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ||
      process.env.CRYSTAL_SIGNED_UPDATES === '1')
  )
    throw new Error(
      'Preview requires Developer ID signing without updater credentials or channel identity',
    );
  if (identity && options.updaterSigning !== 'signed')
    throw new Error('Channel builds require signed updater packages');
  const signing = appSigningConfiguration(options.appSigning);
  if (options.updaterSigning === 'signed')
    requiredEnv('TAURI_SIGNING_PRIVATE_KEY');
  const arch: MacosReleaseArchitecture =
    process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const repoRoot = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../..',
  );
  // GITHUB_SHA belongs to the distribution repository on public CI.
  // Record the actual checked-out application commit instead.
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();
  if (!commitSchema.safeParse(commit).success)
    throw new Error('Release source must have a complete Git commit SHA');
  const nativeRoot = join(repoRoot, 'apps/native');
  const tauriRoot = join(nativeRoot, 'src-tauri');
  const updaterConfig =
    options.updaterSigning === 'signed'
      ? z
          .object({
            plugins: z.object({
              updater: z.object({ pubkey: z.string().min(1) }),
            }),
          })
          .parse(
            JSON.parse(
              await readFile(join(tauriRoot, 'tauri.conf.json'), 'utf8'),
            ),
          ).plugins.updater
      : undefined;
  const output = resolve(requiredEnv('CRYSTAL_RELEASE_OUTPUT'));
  await mkdir(output, { recursive: true });
  // Keep .app staging outside the upload directory: only the explicit packages leave CI.
  const staging = await mkdtemp(join(tmpdir(), 'crystal-distribution-'));
  const appName = variant === 'preview' ? previewApp.productName : 'Crystal';
  const app = join(staging, `${appName}.app`);
  const installer =
    variant === 'preview'
      ? previewInstallerFileName(version, arch)
      : releaseFileNames(version, arch).installer;
  const execute = (
    phase: ReleasePhase,
    command: string,
    args: readonly string[],
  ) => runReleaseStep(phase, () => run({ command, args, cwd: tauriRoot }));
  try {
    // The app installs its helpers' Node runtime on first launch. Never release
    // a catalog whose runtime is unpublished, altered or unable to run here.
    await runReleaseStep('node-runtime', () =>
      verifyPublishedNodeRuntime(process.arch === 'arm64' ? 'arm64' : 'x64'),
    );
    await runNativeLifecycle('release', {
      repoRoot,
      run,
      env: process.env,
      release: {
        version,
        outputDirectory: staging,
        variant,
        signing,
        ...(identity
          ? { bundleVersion: macosBuildVersion(identity.buildNumber) }
          : {}),
      },
    });
    const plistPath = join(app, 'Contents/Info.plist');
    const infoPlist = await readFile(plistPath, 'utf8');
    if (variant === 'preview') assertPreviewPlist(plistPath);
    if (
      plistStringValue(infoPlist, 'CFBundleIdentifier') !==
      (variant === 'preview' ? previewApp.identifier : 'com.crystal.design')
    )
      throw new Error('Unexpected release bundle identity');
    // The release identity and version must match both packaged architectures.
    if (
      plistStringValue(infoPlist, 'CFBundleShortVersionString') !== version ||
      (identity &&
        plistStringValue(infoPlist, 'CFBundleVersion') !==
          macosBuildVersion(identity.buildNumber))
    )
      throw new Error('Unexpected release bundle version');
    if (signing.kind === 'developer-id') {
      const zip = join(staging, `${appName}.notarization.zip`);
      await execute('notarization-archive', '/usr/bin/ditto', [
        '-c',
        '-k',
        '--keepParent',
        app,
        zip,
      ]);
      await notarizeAndStapleMacosArtifact({
        uploadPath: zip,
        staplePath: app,
        artifact: 'app',
      });
      await execute('gatekeeper', 'spctl', [
        '--assess',
        '--type',
        'execute',
        '--verbose',
        app,
      ]);
    }
    await buildMacosDmg({
      repoRoot,
      app,
      output: join(output, installer),
      run,
    });
    if (signing.kind === 'developer-id') {
      await execute('sign-dmg', 'codesign', [
        '--sign',
        signing.identity,
        '--timestamp',
        join(output, installer),
      ]);
      await notarizeAndStapleMacosArtifact({
        uploadPath: join(output, installer),
        staplePath: join(output, installer),
        artifact: 'dmg',
      });
    }
    await execute('verify-app', 'codesign', [
      '--verify',
      '--deep',
      '--strict',
      app,
    ]);
    if (updaterConfig) {
      const { updater } = releaseFileNames(version, arch);
      // Archive only after the app's final signature and stapled ticket are ready.
      await runReleaseStep('updater-archive', () =>
        createMacosUpdaterArchive({
          app,
          archive: join(output, updater),
          run,
        }),
      );
      await runReleaseStep('updater-sign', () =>
        signUpdaterArchive({
          archive: join(output, updater),
          publicKey: updaterConfig.pubkey,
          ...(identity ? { appVersion: version } : {}),
          run,
        }),
      );
    }
    await runReleaseStep('release-metadata', async () => {
      const metadata = buildMetadataSchema.parse({
        version,
        architecture: arch,
        commit,
        appSigning: options.appSigning,
        updaterSigning: options.updaterSigning,
      });
      const extra =
        variant === 'preview'
          ? { variant, identifier: previewApp.identifier }
          : identity;
      await writeFile(
        join(output, `build-${arch}.json`),
        `${JSON.stringify({ ...metadata, ...extra }, null, 2)}\n`,
      );
    });
  } finally {
    await runReleaseStep('cleanup', () =>
      rm(staging, { recursive: true, force: true }),
    );
  }
}
