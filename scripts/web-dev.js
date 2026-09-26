#!/usr/bin/env node
// `pnpm web:dev` used to run the web app and the server's own (unauthenticated)
// `dev` script in parallel. The whole product now sits behind sign-in (see the
// unified-auth spec §8), and the server's plain `dev` mode never mounts the auth
// routes at all — so that combination only ever produced "could not restore your
// session" and nothing past it. Delegate to the private crystal-server launcher,
// which boots the same real infrastructure (Postgres, Redis, MinIO, Dex, Mailpit)
// and the production-composed server `native:dev` uses, pointed at the web app's
// origin instead of native's. Unlike `native-dev.js`, there is no older-checkout
// fallback: a client with no server to authenticate against is not a smaller
// version of this product, so refuse rather than pretend it works.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  describeDevStack,
  devStackEnv,
  parseSlotArgument,
  resolveLauncherStack,
} from './dev-stack.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let stopping = false;
let child;

function stop(code) {
  if (stopping) return;
  stopping = true;
  if (child?.pid) {
    try {
      // Negative pid targets the whole detached process group so the launcher's
      // own descendants (server watcher, Vite) are stopped too, not just the shell.
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') console.error(`[web:dev] ${error.message}`);
    }
  }
  setTimeout(() => process.exit(code), 1500);
}

process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));

async function main() {
  const links = spawnSync('bash', ['scripts/ensure-links.sh'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (links.error) throw links.error;
  if (links.status !== 0) throw new Error('Workspace links are not ready.');

  const privateLauncher = 'apps/server/local/web-dev.sh';
  if (!existsSync(resolve(root, privateLauncher))) {
    console.error(
      '[web:dev] The product is gated behind sign-in and needs the private ' +
        `crystal-server launcher (${privateLauncher}) to boot a server that mounts ` +
        'the auth routes. Without it the app can only ever show "could not restore ' +
        'your session". Run `pnpm setup:submodules --bootstrap` to get access to it.',
    );
    process.exitCode = 1;
    return;
  }

  const stack = await resolveLauncherStack(
    'web',
    parseSlotArgument(process.argv.slice(2)),
  );
  console.log(`${describeDevStack(stack, 'web')}. Ctrl+C stops this session.`);
  child = spawn('bash', [privateLauncher, '--slot', String(stack.slot)], {
    cwd: root,
    env: { ...process.env, ...devStackEnv(stack) },
    stdio: 'inherit',
    detached: true,
  });
  child.once('error', (error) => {
    console.error(`[web:dev] ${error.message}`);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    if (stopping) return;
    process.exit(signal ? 1 : (code ?? 1));
  });
}

main().catch((error) => {
  console.error(`[web:dev] ${error.message}`);
  process.exitCode = 1;
});
