import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

const CLI = resolve(import.meta.dirname, '..');
const crystal = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/main.ts', ...args], {
    cwd: CLI,
    encoding: 'utf8',
  });

it('does not name the command that changes code in its usage', () => {
  const { status, stderr } = crystal();
  expect(status).toBe(2);
  expect(stderr).toContain('usage: crystal <init|check|follow|connect>');
  expect(stderr).not.toMatch(/apply|experimental/);
}, 20_000);

it('refuses apply without its flag before it touches the project', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'crystal-cli-usage-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const refused = crystal('apply', dir, '--run', 'node server.cjs');
  expect(refused.status).toBe(2);
  expect(refused.stderr).toContain('does not change the code');
  expect(await readdir(dir)).toEqual([]);

  // with the flag it goes on, to ask how this project runs
  const { status, stderr } = crystal('apply', '--experimental', dir);
  expect(status).toBe(2);
  expect(stderr).toContain('Say how the project runs');
}, 20_000);
