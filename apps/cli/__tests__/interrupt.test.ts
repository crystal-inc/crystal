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

/** Never shows a page, so the command is still waiting for it when it is interrupted. */
const server = (
  answer: string,
) => `const { writeFileSync } = require('node:fs');
require('node:http').createServer((_, res) => {
  ${answer}
  writeFileSync(process.env.PID_FILE, String(process.pid));
}).listen(process.env.PORT);`;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

it.each([
  ['is not ready', 'res.statusCode = 503; res.end();'],
  ['is compiling its first page', ''],
])(
  'ends a server that %s and removes its private copy when interrupted',
  async (_, answer) => {
    const root = await mkdtemp(join(tmpdir(), 'crystal-cli-interrupt-'));
    const project = join(root, 'project');
    const copies = join(root, 'copies');
    const pidFile = join(root, 'server.pid');
    await mkdir(project);
    await mkdir(copies);
    await writeFile(join(project, 'server.cjs'), server(answer));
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
    const pid = await vi.waitFor(
      async () => {
        const written = Number(await readFile(pidFile, 'utf8'));
        expect(written).toBeGreaterThan(0);
        return written;
      },
      { timeout: 20_000, interval: 50 },
    );
    onTestFinished(async () => {
      command.kill('SIGKILL');
      if (isRunning(pid)) process.kill(pid, 'SIGKILL');
      await rm(root, { recursive: true, force: true });
    });
    const copiesNow = async () =>
      (await readdir(copies)).filter((name) =>
        name.startsWith('crystal-copy-'),
      );
    expect(await copiesNow()).toHaveLength(1);

    command.kill('SIGINT');

    expect(await exited).toBe(130);
    expect(isRunning(pid)).toBe(false);
    expect(await copiesNow()).toEqual([]);
    expect(await readdir(join(project, '.crystal'))).toEqual(['crystal.json']);
  },
  30_000,
);
