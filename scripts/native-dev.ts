import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { stopDevProcesses } from './dev-processes.ts';
import {
  describeDevStack,
  devStackEnv,
  nativeDevIdentifier,
  parseSlotArgument,
  resolveLauncherStack,
} from './dev-stack.ts';
import { prepareBenchWorkspaces } from './bench-workspaces.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const children: ChildProcess[] = [];
let stopping = false;
let nativeAppIdentifier: string | undefined;

function stopNativeApp(): Promise<void> {
  if (
    process.platform !== 'darwin' ||
    nativeAppIdentifier === undefined ||
    children.length === 0
  ) {
    return Promise.resolve();
  }
  return new Promise((resolveStop) => {
    // LaunchServices owns the app started by open -W; it is not a descendant
    // of this launcher. Address only this session's exact bundle identifier.
    const quit = spawn(
      'swift',
      [
        resolve(root, 'apps/native/scripts/dev/quit-worktree-app.swift'),
        nativeAppIdentifier,
        '--force',
      ],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
        detached: true,
        timeout: 15_000,
        killSignal: 'SIGKILL',
      },
    );
    quit.once('error', (error) => {
      console.error(
        `[native:dev] Could not close the dev app: ${error.message}`,
      );
      resolveStop();
    });
    quit.once('exit', (code, signal) => {
      if (code !== 0 || signal) {
        console.error(
          `[native:dev] Dev app shutdown failed (${signal ?? code}).`,
        );
      }
      resolveStop();
    });
  });
}

function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  void Promise.all([
    stopDevProcesses(children, (message) => {
      console.error(`[native:dev] ${message}`);
    }),
    stopNativeApp(),
  ]).then(() => process.exit(code));
}

process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));

function start(
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): void {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    detached: true,
  });
  children.push(child);
  child.once('error', (error) => {
    console.error(`[native:dev] ${error.message}`);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (stopping) return;
    if (code !== 0 || signal)
      console.error(`[native:dev] ${command} stopped (${signal ?? code}).`);
    stop(code ?? 1);
  });
}

/**
 * Waits as long as the process serving `url` runs: a first run compiles render-core's WASM
 * before Vite listens, which takes as long as it takes. A process that exits stops the launcher.
 */
async function waitFor(url: string): Promise<void> {
  while (!stopping) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The backend or renderer compiler may still be starting.
    }
    await delay(250);
  }
}

/**
 * `pnpm native:dev` — no server: the app opens signed in to one fixed dev account
 * (apps/native/src/dev/devAccount.ts). `--local` runs the local dev stack, `--hosted` the
 * hosted API from apps/native/hosted.env.
 */
type Backend = 'none' | 'local' | 'hosted';

function backendArgument(args: readonly string[]): Backend {
  const hosted = args.includes('--hosted');
  const local = args.includes('--local');
  if (hosted && local) throw new Error('Pass either --local or --hosted.');
  return hosted ? 'hosted' : local ? 'local' : 'none';
}

async function main(): Promise<void> {
  const backend = backendArgument(process.argv.slice(2));
  const hosted = backend === 'hosted';
  if (hosted) {
    const apiUrl = process.env.VITE_API_URL;
    if (!apiUrl || new URL(apiUrl).protocol !== 'https:') {
      throw new Error(
        'Hosted dev requires an HTTPS VITE_API_URL in apps/native/hosted.env.',
      );
    }
  }
  // Without a server the private checkout is optional (the build skips Local AI without it).
  const links = spawnSync(
    'bash',
    [
      'scripts/ensure-links.sh',
      ...(backend === 'none'
        ? ['--allow-uninitialized', '.private/crystal-server']
        : []),
    ],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
  if (links.error) throw links.error;
  if (links.status !== 0) throw new Error('Workspace links are not ready.');

  const stack = await resolveLauncherStack(
    'native',
    parseSlotArgument(process.argv.slice(2)),
  );
  const stackEnv = devStackEnv(stack);
  const configPath = resolve(root, 'apps/native/src-tauri/tauri.conf.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
    identifier?: unknown;
  };
  if (typeof config.identifier !== 'string') {
    throw new Error('Native Tauri config requires a bundle identifier.');
  }
  nativeAppIdentifier = nativeDevIdentifier(stack, config.identifier);
  console.log(
    backend === 'hosted'
      ? `[native:dev:hosted] slot ${stack.slot} · API ${process.env.VITE_API_URL} · frontend :${stack.nativePort} · app "${stack.nativeAppName}". Ctrl+C stops this session.`
      : backend === 'none'
        ? `[native:dev] slot ${stack.slot} · no server, signed in to the dev account · frontend :${stack.nativePort} · app "${stack.nativeAppName}". Ctrl+C stops this session.`
        : `${describeDevStack(stack, 'native')}. Ctrl+C stops this session.`,
  );

  if (process.argv.includes('--bench-workspaces'))
    prepareBenchWorkspaces((message) =>
      console.warn(`[native:dev] ${message}`),
    );

  if (backend !== 'local') {
    // Neither mode starts a server: hosted talks to the hosted API, `none` to nobody.
    const env =
      backend === 'none' ? { ...stackEnv, VITE_DEV_ACCOUNT: 'true' } : stackEnv;
    start('pnpm', ['--filter', 'native', 'dev:macos'], env);
    await waitFor(stack.nativeOrigin);
    if (!stopping) start('pnpm', ['--filter', 'native', 'dev:native'], env);
    return;
  }

  const privateLauncher = 'apps/server/local/native-dev.sh';
  if (existsSync(resolve(root, privateLauncher))) {
    start('bash', [privateLauncher, '--slot', String(stack.slot)], stackEnv);
    return;
  }

  // Older server checkouts expose local RPC but do not mount auth/documents.
  // Use the product's existing local composition for this standalone session.
  console.log(
    '[native:dev] Local documents only: this server checkout has no auth launcher.',
  );
  start('pnpm', ['--filter', 'server', 'dev:canvas-autocomplete'], {
    ...stackEnv,
    PORT: String(stack.apiPort),
    API_PUBLIC_ORIGIN: stack.nativeOrigin,
  });
  await waitFor(`${stack.apiOrigin}/health`);
  if (stopping) return;
  start('pnpm', ['--filter', 'native', 'dev:macos'], {
    ...stackEnv,
    VITE_API_URL: stack.nativeOrigin,
    VITE_LOCAL_DOCUMENT_CONNECTION: 'false',
  });
  await waitFor(stack.nativeOrigin);
  if (!stopping) start('pnpm', ['--filter', 'native', 'dev:native'], stackEnv);
}

main().catch((error: unknown) => {
  console.error(
    `[native:dev] ${error instanceof Error ? error.message : String(error)}`,
  );
  stop(1);
});
