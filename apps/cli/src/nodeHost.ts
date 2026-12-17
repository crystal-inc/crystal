// The command line's `LinkHost`: private copies of a project run with its
// own command, captured in a headless browser. The project's folder itself is
// never touched; every copy lives in a temporary folder and is removed.

import { spawn, type ChildProcess } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import type { LinkHost } from '@repo/code-link/link';
import { SKIPPED_DIRECTORIES } from '@repo/code-link/projectFiles';
import { captureFrameInPage, webFrame } from '@repo/code-link/web';
import type { Frame } from '@repo/code-link/frame';
import { DEFAULT_VIEWPORT, type ProjectConfig } from './project';

const START_TIMEOUT_MS = 90_000;

export interface NodeHost extends LinkHost {
  close(): Promise<void>;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no port')),
      );
    });
  });
}

async function waitForServer(
  url: string,
  child: ChildProcess,
  output: () => string,
): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(
        `The project's run command exited (${child.exitCode}):\n${output().slice(-2000)}`,
      );
    try {
      if ((await fetch(url)).status < 500) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `The project did not answer at ${url} within ${START_TIMEOUT_MS / 1000} s:\n${output().slice(-2000)}`,
  );
}

export function createNodeHost(dir: string, config: ProjectConfig): NodeHost {
  const viewport = config.viewport ?? DEFAULT_VIEWPORT;
  let browser: Promise<Browser> | null = null;
  let running: { child: ChildProcess; folder: string } | null = null;

  const stop = async () => {
    const current = running;
    running = null;
    if (!current) return;
    if (current.child.exitCode === null && current.child.pid) {
      try {
        process.kill(-current.child.pid, 'SIGTERM');
      } catch {
        current.child.kill('SIGTERM');
      }
      await new Promise((r) => current.child.once('exit', r).once('error', r));
    }
    await rm(current.folder, { recursive: true, force: true });
  };

  return {
    concurrency: 2,
    async start(files) {
      await stop();
      const folder = await mkdtemp(join(tmpdir(), 'crystal-copy-'));
      const copy = join(folder, basename(dir));
      await cp(dir, copy, {
        recursive: true,
        filter: (src) => !SKIPPED_DIRECTORIES.has(basename(src)) || src === dir,
      });
      // dependencies are shared with the project, never copied
      if (await stat(join(dir, 'node_modules')).catch(() => null))
        await symlink(
          join(dir, 'node_modules'),
          join(copy, 'node_modules'),
          'dir',
        );
      for (const [path, text] of files) {
        await mkdir(dirname(join(copy, path)), { recursive: true });
        await writeFile(join(copy, path), text);
      }
      const port = await freePort();
      const command = config.run.replaceAll('{port}', String(port));
      const url = (config.url ?? 'http://localhost:{port}/').replaceAll(
        '{port}',
        String(port),
      );
      const child = spawn(command, {
        cwd: copy,
        shell: true,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PORT: String(port) },
      });
      let output = '';
      child.stdout?.on('data', (d) => (output = (output + d).slice(-8000)));
      child.stderr?.on('data', (d) => (output = (output + d).slice(-8000)));
      running = { child, folder };
      await waitForServer(url, child, () => output);
      return url;
    },
    async capture(url, script): Promise<Frame> {
      browser ??= chromium.launch();
      const page = await (
        await browser
      ).newPage({ viewport: { width: viewport.w, height: viewport.h } });
      try {
        await page.addInitScript(script);
        await page.goto(url, { waitUntil: 'networkidle' });
        // esbuild names functions it compiles; the page has no such helper
        await page.evaluate('globalThis.__name = (f) => f');
        const { nodes } = await page.evaluate(captureFrameInPage, {
          still: 3,
          attempts: 120,
        });
        return webFrame(nodes, viewport);
      } finally {
        await page.close();
      }
    },
    async close() {
      await stop();
      if (browser) await (await browser).close();
    },
  };
}
