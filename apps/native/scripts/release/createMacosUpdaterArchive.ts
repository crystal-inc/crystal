import { basename, dirname } from 'node:path';
import type { NativeProcessStep } from '../build/native.ts';

export async function createMacosUpdaterArchive(
  input: Readonly<{
    app: string;
    archive: string;
    run: (step: NativeProcessStep) => Promise<void>;
  }>,
): Promise<void> {
  const directory = dirname(input.app);
  await input.run({
    command: '/usr/bin/tar',
    args: ['-czf', input.archive, '-C', directory, basename(input.app)],
    cwd: directory,
    // Tauri unpacks AppleDouble metadata as files, breaking signed resource seals.
    env: { COPYFILE_DISABLE: '1' },
  });
}
