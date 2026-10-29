import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { buildMacosDmg } from '../scripts/release/buildMacosDmg';

it('logs only the failed disk-image phase before propagating the internal error', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-dmg-test-'));
  const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const failure = new Error('private fixture content /private/source');
  try {
    const app = join(root, 'app');
    await writeFile(app, 'fixture');
    await expect(
      buildMacosDmg({
        repoRoot: root,
        app,
        output: join(root, 'installer.dmg'),
        run: async (step) => {
          if (step.command === '/usr/bin/hdiutil' && step.args[0] === 'resize')
            throw failure;
        },
      }),
    ).rejects.toBe(failure);
    expect(report.mock.calls).toEqual([['DMG operation failed: phase=resize']]);
  } finally {
    report.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});
