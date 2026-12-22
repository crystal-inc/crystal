import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

const tsx = createRequire(import.meta.url).resolve('tsx');
const source = new URL('../', import.meta.url);

async function until<T>(read: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null) return value;
    await delay(25);
  }
  throw new Error('Dev launcher did not reach the expected state');
}

interface Service {
  pid: number;
  port: number;
}

async function serviceAt(path: string): Promise<Service | null> {
  return readFile(path, 'utf8')
    .then(JSON.parse)
    .catch(() => null);
}

function portAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

for (const mode of ['native', 'web'] as const) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    test(`${mode}:dev releases descendant process groups after ${signal} without stopping another session`, async () => {
      const root = await mkdtemp(join(tmpdir(), 'crystal-dev-shutdown-'));
      const services: Service[] = [];
      await mkdir(join(root, 'scripts'));
      await mkdir(join(root, 'apps/server/local'), { recursive: true });
      await writeFile(join(root, 'package.json'), '{"type":"module"}');
      for (const name of [
        'native-dev.ts',
        'web-dev.ts',
        'dev-stack.ts',
        'dev-processes.ts',
        'windows-dev-process.ts',
        'pnpm-invocation.ts',
        'bench-workspaces.ts',
      ]) {
        const path = new URL(name, source);
        if (existsSync(path)) await copyFile(path, join(root, 'scripts', name));
      }
      await writeFile(join(root, 'scripts/ensure-links.sh'), 'exit 0\n');
      if (mode === 'native') {
        await mkdir(join(root, 'apps/native/src-tauri'), { recursive: true });
        await mkdir(join(root, 'apps/native/scripts/dev'), { recursive: true });
        await writeFile(
          join(root, 'apps/native/src-tauri/tauri.conf.json'),
          JSON.stringify({
            identifier: `com.crystal.launcher-test.${randomUUID()}`,
          }),
        );
        await copyFile(
          new URL('../apps/native/scripts/dev/quit-worktree-app.swift', source),
          join(root, 'apps/native/scripts/dev/quit-worktree-app.swift'),
        );
      }
      // Real processes model the private shell's set -m watcher groups and
      // Turbo's additional frontend group. The API deliberately ignores TERM.
      await writeFile(
        join(root, 'service.cjs'),
        `
        const fs = require('node:fs');
        const { spawn } = require('node:child_process');
        process.on('SIGTERM', () => {});
        const server = require('node:net').createServer();
        server.listen(0, '127.0.0.1', () => {
          fs.writeFileSync(process.argv[2], JSON.stringify({ pid: process.pid, port: server.address().port }));
          if (process.argv[3]) spawn(process.execPath, [__filename, process.argv[3]], { detached: true, stdio: 'ignore' });
        });
      `,
      );
      await writeFile(
        join(root, `apps/server/local/${mode}-dev.sh`),
        `
        set -m
        cleanup() {
          trap '' INT TERM
          kill -TERM -- "-$watcher" 2>/dev/null || true
          sleep 5
          kill -KILL -- "-$watcher" 2>/dev/null || true
        }
        trap cleanup EXIT
        trap 'exit 143' TERM
        "${process.execPath}" service.cjs api.json frontend.json </dev/null &
        watcher=$!
        wait "$watcher"
      `,
      );
      const unrelated = spawn(
        process.execPath,
        ['service.cjs', 'unrelated.json'],
        {
          cwd: root,
          stdio: 'ignore',
        },
      );
      const launcher = spawn(
        process.execPath,
        // `native:dev` alone runs without a server; `--local` runs the private stack.
        [
          '--import',
          tsx,
          `scripts/${mode}-dev.ts`,
          ...(mode === 'native' ? ['--local'] : []),
        ],
        {
          cwd: root,
          stdio: 'ignore',
        },
      );
      const exited = new Promise((resolve) => launcher.once('exit', resolve));
      try {
        const other = await until(() =>
          serviceAt(join(root, 'unrelated.json')),
        );
        const api = await until(() => serviceAt(join(root, 'api.json')));
        services.push(api);
        const frontend = await until(() =>
          serviceAt(join(root, 'frontend.json')),
        );
        services.push(frontend);
        assert.equal(await portAvailable(api.port), false);
        assert.equal(await portAvailable(frontend.port), false);
        launcher.kill(signal);
        assert.equal(
          await Promise.race([
            exited,
            delay(8_000, undefined, { ref: false }).then(() => {
              throw new Error('Launcher did not stop');
            }),
          ]),
          signal === 'SIGINT' ? 130 : 143,
        );
        // Socket release, rather than the parent's exit, is the shutdown contract.
        assert.equal(
          await portAvailable(api.port),
          true,
          'API survived launcher shutdown',
        );
        assert.equal(
          await portAvailable(frontend.port),
          true,
          'frontend survived launcher shutdown',
        );
        assert.equal(
          await portAvailable(other.port),
          false,
          'another session was stopped',
        );
      } finally {
        launcher.kill('SIGKILL');
        unrelated.kill('SIGKILL');
        for (const service of services) {
          try {
            process.kill(service.pid, 'SIGKILL');
          } catch {
            /* Already stopped. */
          }
        }
        await exited;
        await rm(root, { recursive: true, force: true });
      }
    });
  }
}
