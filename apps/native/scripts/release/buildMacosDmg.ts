import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NativeProcessStep } from '../build/native.ts';

type DmgPhase =
  | 'convert-template'
  | 'resize'
  | 'attach'
  | 'copy-app'
  | 'verify-app'
  | 'detach'
  | 'convert-final'
  | 'verify-image'
  | 'cleanup-detach';

export async function buildMacosDmg({
  repoRoot,
  app,
  output,
  run,
}: {
  readonly repoRoot: string;
  readonly app: string;
  readonly output: string;
  readonly run: (step: NativeProcessStep) => Promise<void>;
}): Promise<void> {
  const nativeRoot = join(repoRoot, 'apps/native');
  const template = join(nativeRoot, 'src-tauri/dmg/template.dmg');
  // Apparent size accounts for compressed source files; allow filesystem overhead.
  const sizeInKiB = Number.parseInt(
    execFileSync('/usr/bin/du', ['-A', '-k', '-s', app], { encoding: 'utf8' }),
    10,
  );
  if (!Number.isFinite(sizeInKiB) || sizeInKiB <= 0)
    throw new Error('Cannot determine the app size for DMG packaging');
  const sizeInMiB = Math.ceil((sizeInKiB / 1024) * 1.2) + 128;
  const staging = await mkdtemp(join(tmpdir(), 'crystal-dmg-'));
  const writable = join(staging, 'working.dmg');
  const mount = join(staging, 'volume');
  const execute = async (
    phase: DmgPhase,
    command: string,
    args: readonly string[],
  ) => {
    try {
      await run({ command, args, cwd: nativeRoot });
    } catch (error) {
      console.error(`DMG operation failed: phase=${phase}`);
      throw error;
    }
  };
  let mounted = false;
  try {
    await mkdir(mount);
    // Converting the template preserves its Finder metadata and background alias.
    await execute('convert-template', '/usr/bin/hdiutil', [
      'convert',
      template,
      '-format',
      'UDRW',
      '-o',
      writable,
    ]);
    await execute('resize', '/usr/bin/hdiutil', [
      'resize',
      '-size',
      `${sizeInMiB}m`,
      writable,
    ]);
    await execute('attach', '/usr/bin/hdiutil', [
      'attach',
      '-nobrowse',
      '-mountpoint',
      mount,
      writable,
    ]);
    mounted = true;
    // Copy the final signed/stapled app without changing its Finder attributes.
    await execute('copy-app', '/usr/bin/ditto', [
      app,
      join(mount, 'Crystal.app'),
    ]);
    await execute('verify-app', '/usr/bin/codesign', [
      '--verify',
      '--deep',
      '--strict',
      join(mount, 'Crystal.app'),
    ]);
    await execute('detach', '/usr/bin/hdiutil', ['detach', mount]);
    mounted = false;
    await execute('convert-final', '/usr/bin/hdiutil', [
      'convert',
      writable,
      '-format',
      'UDZO',
      '-o',
      output,
    ]);
    await execute('verify-image', '/usr/bin/hdiutil', ['verify', output]);
  } finally {
    // Never delete staging under a still-mounted image, including after a failed build.
    if (mounted)
      await execute('cleanup-detach', '/usr/bin/hdiutil', ['detach', mount]);
    await rm(staging, { recursive: true, force: true });
  }
}
