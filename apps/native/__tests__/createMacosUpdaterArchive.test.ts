import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { createMacosUpdaterArchive } from '../scripts/release/createMacosUpdaterArchive';

it.skipIf(process.platform !== 'darwin')(
  'preserves app files without AppleDouble resources that break the Tauri updater and code seals',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'crystal updater archive '));
    const app = join(root, 'Crystal.app');
    const executable = join(
      app,
      'Contents/XPCServices/Host.xpc/Contents/MacOS/Host',
    );
    const archive = join(root, 'Crystal.app.tar.gz');
    const env = { ...process.env };
    delete env.COPYFILE_DISABLE;
    try {
      await mkdir(dirname(executable), { recursive: true });
      await writeFile(executable, 'executable fixture', { mode: 0o755 });
      for (const path of [app, executable])
        execFileSync('/usr/bin/xattr', [
          '-wx',
          'com.apple.FinderInfo',
          '0000000000000000040000000000000000000000000000000000000000000000',
          path,
        ]);
      await createMacosUpdaterArchive({
        app,
        archive,
        run: async (step) => {
          execFileSync(step.command, [...step.args], {
            cwd: step.cwd,
            env: { ...env, ...step.env },
          });
        },
      });
      const tar = gunzipSync(await readFile(archive));
      expect(tar.includes(Buffer.from('._Crystal.app'))).toBe(false);
      expect(tar.includes(Buffer.from('._Host'))).toBe(false);
      expect(
        execFileSync(
          '/usr/bin/tar',
          [
            '-xOzf',
            archive,
            'Crystal.app/Contents/XPCServices/Host.xpc/Contents/MacOS/Host',
          ],
          { env, encoding: 'utf8' },
        ),
      ).toBe('executable fixture');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
