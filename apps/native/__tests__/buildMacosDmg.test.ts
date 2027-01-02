import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
          if (step.args[0]?.endsWith('/buildMacosDmg.py')) throw failure;
        },
      }),
    ).rejects.toBe(failure);
    expect(report.mock.calls).toEqual([
      ['DMG operation failed: phase=build-image'],
    ]);
  } finally {
    report.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['Crystal', 'Crystal Preview'])(
  'lays out %s and rejects an incomplete library copy without disclosing tool output',
  async (name) => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-dmg-copy-test-'));
    try {
      const app = join(root, `${name}.app`);
      const background = join(root, 'background.tiff');
      await mkdir(app);
      await writeFile(background, 'fixture');
      const builder = fileURLToPath(
        new URL('../scripts/release/buildMacosDmg.py', import.meta.url),
      );
      const fixture = `
import runpy, sys, types
from pathlib import Path
def incomplete_copy(output, volume, **kwargs):
    app = Path(sys.argv[1])
    settings = kwargs['settings']
    assert volume == app.stem
    assert settings['files'] == [str(app)]
    assert settings['icon_locations'] == {app.name: (220, 228), 'Applications': (500, 228)}
    kwargs['callback']({'type': 'operation::finished', 'operation': 'file::add', 'file': sys.argv[1]})
sys.modules['dmgbuild'] = types.SimpleNamespace(build_dmg=incomplete_copy)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name='__main__')
`;
      const result = await new Promise<{
        code: number;
        stdout: string;
        stderr: string;
      }>((done) => {
        execFile(
          'python3',
          ['-c', fixture, builder, app, background, join(root, 'output.dmg')],
          { encoding: 'utf8', timeout: 10000 },
          (error, stdout, stderr) => {
            done({
              code: error
                ? typeof error.code === 'number'
                  ? error.code
                  : 1
                : 0,
              stdout,
              stderr,
            });
          },
        );
      });
      expect(result).toEqual({
        code: 1,
        stdout: '',
        stderr: 'DMG operation failed: phase=verify-app\n',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  15000,
);

it('announces disk-image boundaries before execution and stops at failure without exposing it', async () => {
  const messages: string[] = [];
  const phases = ['dmg-prepare-tools', 'dmg-install-tools', 'dmg-build-image'];
  const failure = new Error('private disk image path and tool output');
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let index = 0;
  try {
    await expect(
      buildMacosDmg({
        repoRoot: '/private/source',
        app: '/private/Crystal.app',
        output: '/private/out.dmg',
        reportProgress: (message) => messages.push(message),
        run: async () => {
          expect(messages.at(-1)).toBe(
            `Release step: ${phases[index]} started`,
          );
          if (index++ === 2) throw failure;
        },
      }),
    ).rejects.toBe(failure);
    expect(messages).toEqual([
      'Release step: dmg-prepare-tools started',
      'Release step: dmg-prepare-tools finished',
      'Release step: dmg-install-tools started',
      'Release step: dmg-install-tools finished',
      'Release step: dmg-build-image started',
      'Release step: dmg-build-image failed',
    ]);
    expect(index).toBe(3);
  } finally {
    error.mockRestore();
  }
});
