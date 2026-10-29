import {
  runReleaseStep,
  type ReleaseProgressReporter,
} from './releaseProgress.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NativeProcessStep } from '../build/native.ts';

export async function buildMacosDmg({
  repoRoot,
  app,
  output,
  run,
  reportProgress,
}: {
  readonly repoRoot: string;
  readonly app: string;
  readonly output: string;
  readonly reportProgress?: ReleaseProgressReporter;
  readonly run: (step: NativeProcessStep) => Promise<void>;
}): Promise<void> {
  const nativeRoot = join(repoRoot, 'apps/native');
  // Only dependency tools live here; the library owns its image and mount lifecycle.
  const tools = await mkdtemp(join(tmpdir(), 'crystal-dmg-tools-'));
  const python = join(tools, 'bin/python');
  const execute = async (
    phase: 'prepare-tools' | 'install-tools' | 'build-image' | 'verify-image',
    command: string,
    args: readonly string[],
  ) => {
    try {
      await runReleaseStep(
        `dmg-${phase}`,
        () => run({ command, args, cwd: nativeRoot }),
        reportProgress,
      );
    } catch (error) {
      console.error(`DMG operation failed: phase=${phase}`);
      throw error;
    }
  };
  try {
    await execute('prepare-tools', 'python3', ['-m', 'venv', tools]);
    await execute('install-tools', python, [
      '-m',
      'pip',
      'install',
      '--disable-pip-version-check',
      '--no-cache-dir',
      '--require-hashes',
      '--only-binary=:all:',
      '-r',
      join(nativeRoot, 'scripts/release/dmg-requirements.txt'),
    ]);
    await execute('build-image', python, [
      join(nativeRoot, 'scripts/release/buildMacosDmg.py'),
      app,
      join(nativeRoot, 'src-tauri/dmg/background.tiff'),
      output,
    ]);
    await execute('verify-image', '/usr/bin/hdiutil', ['verify', output]);
  } finally {
    await rm(tools, { recursive: true, force: true });
  }
}
