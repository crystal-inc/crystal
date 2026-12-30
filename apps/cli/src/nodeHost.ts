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
import { CaptureCancelledError } from '@repo/code-link/probe';
import { SKIPPED_DIRECTORIES } from '@repo/code-link/projectFiles';
import { captureFrameInPage, webFrame } from '@repo/code-link/web';
import type { Frame } from '@repo/code-link/frame';
import { DEFAULT_VIEWPORT, type ProjectConfig } from './project';

const START_TIMEOUT_MS = 90_000;
/** How long a run command may take to end by itself before it is killed. */
const STOP_GRACE_MS = 5_000;

export interface NodeHost extends LinkHost {
  /**
   * Ends the running copy and the browser, also while a copy is starting. A
   * `start` or `capture` still open then rejects as cancelled, so an
   * interrupted command writes nothing of what it had measured.
   */
  close(): Promise<void>;
}

/**
 * `script`, doing nothing in a document or frame of another site: only pages of
 * this machine, and of the host the project's own `url` names, get it.
 */
export function onOwnPages(script: string, url: string): string {
  const own = JSON.stringify(new URL(url).hostname);
  return `if (location.hostname === ${own} || /^(localhost|127(\\.\\d+){3}|\\[::1\\])$/.test(location.hostname)) {\n${script}\n}`;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ends a run command with everything it started, and waits until all of it is gone. */
async function endProcessGroup(child: ChildProcess): Promise<void> {
  const { pid } = child;
  if (!pid) return;
  /** Whether anything of the group was still there to get the signal. */
  const send = (signal: NodeJS.Signals | 0): boolean => {
    try {
      return process.kill(-pid, signal);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  };
  if (!send('SIGTERM')) return;
  const deadline = Date.now() + STOP_GRACE_MS;
  while (send(0) && Date.now() < deadline) await pause(50);
  send('SIGKILL');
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
  closing: AbortSignal,
): Promise<void> {
  const deadline = AbortSignal.timeout(START_TIMEOUT_MS);
  // a server may take a request and hold it while it compiles its first page
  const waiting = AbortSignal.any([closing, deadline]);
  while (!deadline.aborted) {
    closing.throwIfAborted();
    if (child.exitCode !== null)
      throw new Error(
        `The project's run command exited (${child.exitCode}):\n${output().slice(-2000)}`,
      );
    try {
      if ((await fetch(url, { signal: waiting })).status < 500) return;
    } catch {
      // not listening yet
    }
    await pause(250);
  }
  throw new Error(
    `The project did not answer at ${url} within ${START_TIMEOUT_MS / 1000} s:\n${output().slice(-2000)}`,
  );
}

export function createNodeHost(dir: string, config: ProjectConfig): NodeHost {
  const viewport = config.viewport ?? DEFAULT_VIEWPORT;
  let browser: Promise<Browser> | null = null;
  let running: { folder: string; child?: ChildProcess } | null = null;
  let starting: Promise<unknown> = Promise.resolve();
  const closing = new AbortController();

  const stop = async () => {
    const current = running;
    running = null;
    if (!current) return;
    if (current.child) await endProcessGroup(current.child);
    await rm(current.folder, { recursive: true, force: true });
  };

  const startCopy = async (
    files: ReadonlyMap<string, string>,
  ): Promise<string> => {
    await stop();
    closing.signal.throwIfAborted();
    const folder = await mkdtemp(join(tmpdir(), 'crystal-copy-'));
    const current: NonNullable<typeof running> = { folder };
    running = current;
    const copy = join(folder, basename(dir));
    await cp(dir, copy, {
      recursive: true,
      filter: (src) => {
        closing.signal.throwIfAborted();
        return !SKIPPED_DIRECTORIES.has(basename(src)) || src === dir;
      },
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
    closing.signal.throwIfAborted();
    const child = spawn(command, {
      cwd: copy,
      shell: true,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(port) },
    });
    current.child = child;
    let output = '';
    child.stdout?.on('data', (d) => (output = (output + d).slice(-8000)));
    child.stderr?.on('data', (d) => (output = (output + d).slice(-8000)));
    await waitForServer(url, child, () => output, closing.signal);
    return url;
  };

  /** What `work` answers; cancelled once the host closes, however the work ended. */
  const whileOpen = async <T>(work: Promise<T>): Promise<T> => {
    const [outcome] = await Promise.allSettled([work]);
    if (closing.signal.aborted)
      throw new CaptureCancelledError('The run was interrupted.');
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  };

  const captureCopy = async (url: string, script: string): Promise<Frame> => {
    closing.signal.throwIfAborted();
    // this host ends the browser itself, after the project's copy
    browser ??= chromium.launch({
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    const page = await (
      await browser
    ).newPage({ viewport: { width: viewport.w, height: viewport.h } });
    try {
      await page.addInitScript(onOwnPages(script, url));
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
  };

  return {
    concurrency: 2,
    start(files) {
      const copy = startCopy(files);
      starting = copy.catch(() => undefined);
      return whileOpen(copy);
    },
    capture: (url, script) => whileOpen(captureCopy(url, script)),
    async close() {
      closing.abort();
      await starting;
      await stop();
      if (browser) await (await browser).close();
    },
  };
}
