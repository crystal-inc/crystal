import { spawn } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

const CLI = resolve(import.meta.dirname, '..');

/** Never answers a page, so the command is still waiting for it when it is interrupted. */
const SERVER = `require('node:fs').writeFileSync(process.env.PID_FILE, String(process.pid));
require('node:http').createServer((_, res) => { res.statusCode = 503; res.end(); }).listen(process.env.PORT);`;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

it('ends the project’s server and removes its private copy when interrupted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'crystal-cli-interrupt-'));
  const project = join(root, 'project');
  const copies = join(root, 'copies');
  const pidFile = join(root, 'server.pid');
  await mkdir(project);
  await mkdir(copies);
  await writeFile(join(project, 'server.cjs'), SERVER);
  const command = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      'src/main.ts',
      'init',
      project,
      '--run',
      'node server.cjs',
    ],
    { cwd: CLI, env: { ...process.env, TMPDIR: copies, PID_FILE: pidFile } },
  );
  const exited = new Promise<number | null>((done) =>
    command.once('exit', done),
  );
  const server = await vi.waitFor(
    async () => {
      const pid = Number(await readFile(pidFile, 'utf8'));
      expect(pid).toBeGreaterThan(0);
      return pid;
    },
    { timeout: 40_000, interval: 50 },
  );
  onTestFinished(async () => {
    if (isRunning(server)) process.kill(server, 'SIGKILL');
    await rm(root, { recursive: true, force: true });
  });
  const copiesNow = async () =>
    (await readdir(copies)).filter((name) => name.startsWith('crystal-copy-'));
  expect(await copiesNow()).toHaveLength(1);

  command.kill('SIGINT');

  expect(await exited).toBe(130);
  expect(isRunning(server)).toBe(false);
  expect(await copiesNow()).toEqual([]);
  expect(await readdir(join(project, '.crystal'))).toEqual(['crystal.json']);
}, 60_000);
