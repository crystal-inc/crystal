import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  describeDevStack,
  devStackEnv,
  parseSlotArgument,
  resolveLauncherStack,
} from './dev-stack.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const children: ChildProcess[] = [];
let stopping = false;

function signalChildren(signal: NodeJS.Signals): void {
  for (const child of children) {
    if (!child.pid) continue;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      if (code !== 'ESRCH') console.error(`[native:dev] ${message}`);
    }
  }
}

function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  signalChildren('SIGTERM');
  // Kill only process groups this launcher owns, including watch-process children.
  setTimeout(() => {
    signalChildren('SIGKILL');
    process.exit(code);
  }, 1500);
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

async function waitFor(url: string): Promise<void> {
  const deadline = Date.now() + 180_000;
  while (!stopping && Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // The backend or renderer compiler may still be starting.
    }
    await delay(250);
  }
  if (!stopping) throw new Error(`Timed out waiting for ${url}`);
}

async function main(): Promise<void> {
  const links = spawnSync('bash', ['scripts/ensure-links.sh'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (links.error) throw links.error;
  if (links.status !== 0) throw new Error('Workspace links are not ready.');

  const stack = await resolveLauncherStack(
    'native',
    parseSlotArgument(process.argv.slice(2)),
  );
  const stackEnv = devStackEnv(stack);
  console.log(
    `${describeDevStack(stack, 'native')}. Ctrl+C stops this session.`,
  );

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
    CORS_ORIGINS: stack.nativeOrigin,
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
