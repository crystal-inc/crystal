import { execFileSync, spawn } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runNativeLifecycle, type NativeProcessStep } from './native.ts';
import { refreshLocalAiManifest } from './refreshLocalAiManifest.ts';
import {
  releaseFileNames,
  requireReleaseVersion,
  type MacosReleaseArchitecture,
} from './releaseManifest.ts';

function run(step: NativeProcessStep): Promise<void> {
  return new Promise((resolveStep, reject) => {
    const child = spawn(step.command, step.args, {
      cwd: step.cwd,
      env: { ...process.env, ...step.env },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolveStep();
      else
        reject(
          new Error(
            `${step.command} failed (exit ${String(code)}, signal ${String(signal)})`,
          ),
        );
    });
  });
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing release configuration: ${name}`);
  return value;
}

export async function distributeMacos(): Promise<void> {
  if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch))
    throw new Error('macOS release must be built on a matching macOS runner');
  const version = requireReleaseVersion(requiredEnv('CRYSTAL_RELEASE_VERSION'));
  const mode = requiredEnv('CRYSTAL_RELEASE_MODE');
  if (mode !== 'build' && mode !== 'draft')
    throw new Error('Unknown release mode');
  const signed = mode === 'draft';
  const arch: MacosReleaseArchitecture =
    process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  // GITHUB_SHA belongs to the distribution repository on public CI.
  // Record the actual checked-out application commit instead.
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();
  if (!/^[a-f0-9]{40}$/u.test(commit))
    throw new Error('Release source must have a complete Git commit SHA');
  const nativeRoot = join(repoRoot, 'apps/native');
  const tauriRoot = join(nativeRoot, 'src-tauri');
  const output = resolve(requiredEnv('CRYSTAL_RELEASE_OUTPUT'));
  const identity = signed ? requiredEnv('APPLE_SIGNING_IDENTITY') : '-';
  if (signed) {
    if (!identity.startsWith('Developer ID Application:'))
      throw new Error('A Developer ID Application identity is required');
    for (const name of [
      'APPLE_ID',
      'APPLE_PASSWORD',
      'APPLE_TEAM_ID',
      'TAURI_SIGNING_PRIVATE_KEY',
    ])
      requiredEnv(name);
  }
  await mkdir(output, { recursive: true });
  // Keep .app staging outside the upload directory: only the explicit packages leave CI.
  const staging = await mkdtemp(join(tmpdir(), 'crystal-distribution-'));
  const app = join(staging, 'Crystal.app');
  const { installer, updater } = releaseFileNames(version, arch);
  const execute = (command: string, args: readonly string[]) =>
    run({ command, args, cwd: tauriRoot });
  try {
    await runNativeLifecycle('release', {
      repoRoot,
      run,
      env: process.env,
      release: { version, outputDirectory: staging },
    });
    const infoPlist = await readFile(join(app, 'Contents/Info.plist'), 'utf8');
    if (!infoPlist.includes('<string>com.crystal.design</string>'))
      throw new Error('Unexpected release bundle identity');
    // The release identity and version must match both packaged architectures.
    if (!infoPlist.includes(`<string>${version}</string>`))
      throw new Error('Unexpected release bundle version');
    if (signed) {
      const signing = [
        '--force',
        '--sign',
        identity,
        '--options',
        'runtime',
        '--timestamp',
      ];
      await execute('codesign', [
        ...signing,
        '--entitlements',
        join(
          repoRoot,
          'packages/plugins/plugin-runtime-native/macos/plugin-host.entitlements',
        ),
        join(app, 'Contents/XPCServices/CrystalPluginHost.xpc'),
      ]);
      await execute('codesign', [
        ...signing,
        '--entitlements',
        join(nativeRoot, 'src-tauri/entitlements/node.plist'),
        join(app, 'Contents/Resources/local-ai/bin/node'),
      ]);
      await refreshLocalAiManifest(app);
      await execute('codesign', [...signing, app]);
      await execute('codesign', ['--verify', '--deep', '--strict', app]);
      // Signing can change Node's bytes. Exercise the final, signed private runtime.
      await execute(join(app, 'Contents/Resources/local-ai/bin/node'), [
        '--version',
      ]);
      const zip = join(staging, 'Crystal.notarization.zip');
      await execute('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip]);
      await notarize(zip, execute);
      await execute('xcrun', ['stapler', 'staple', app]);
      await execute('xcrun', ['stapler', 'validate', app]);
      await execute('spctl', [
        '--assess',
        '--type',
        'execute',
        '--verbose',
        app,
      ]);
    }
    // A dedicated directory avoids putting the notarization ZIP or any CI input in the DMG.
    const dmgSource = await mkdtemp(join(tmpdir(), 'crystal-dmg-'));
    try {
      await execute('/usr/bin/ditto', [app, join(dmgSource, 'Crystal.app')]);
      await symlink('/Applications', join(dmgSource, 'Applications'));
      await execute('hdiutil', [
        'create',
        '-volname',
        'Crystal',
        '-srcfolder',
        dmgSource,
        '-format',
        'UDZO',
        '-ov',
        join(output, installer),
      ]);
    } finally {
      await rm(dmgSource, { recursive: true, force: true });
    }
    if (signed) {
      await execute('codesign', [
        '--sign',
        identity,
        '--timestamp',
        join(output, installer),
      ]);
      await notarize(join(output, installer), execute);
      await execute('xcrun', ['stapler', 'staple', join(output, installer)]);
      await execute('xcrun', ['stapler', 'validate', join(output, installer)]);
    }
    await execute('codesign', ['--verify', '--deep', '--strict', app]);
    await execute(join(app, 'Contents/Resources/local-ai/bin/node'), [
      '-e',
      'const f = new Function("return 42"); if (f() !== 42) process.exit(1)',
    ]);
    // Archive only after the app's final signature and stapled ticket are ready.
    await execute('/usr/bin/tar', [
      '-czf',
      join(output, updater),
      '-C',
      staging,
      'Crystal.app',
    ]);
    if (signed)
      await execute('cargo', [
        'tauri',
        'signer',
        'sign',
        join(output, updater),
      ]);
    await writeFile(
      join(output, `build-${arch}.json`),
      `${JSON.stringify({ version, architecture: arch, signed, commit }, null, 2)}\n`,
    );
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function notarize(
  path: string,
  execute: (command: string, args: readonly string[]) => Promise<void>,
): Promise<void> {
  await execute('xcrun', [
    'notarytool',
    'submit',
    path,
    '--apple-id',
    requiredEnv('APPLE_ID'),
    '--password',
    requiredEnv('APPLE_PASSWORD'),
    '--team-id',
    requiredEnv('APPLE_TEAM_ID'),
    '--wait',
    '--timeout',
    '30m',
  ]);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  distributeMacos().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
