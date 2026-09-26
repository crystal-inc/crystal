#!/usr/bin/env node
// The one owner of local dev-stack ports, origins and native dev identity.
// Slot n moves every port by 100·n; slot 0 is the historical 3011/5172/5173.
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** Internal handoff from the root launchers to their children. Never set by hand. */
export const DEV_STACK_ENV = 'CRYSTAL_DEV_STACK';
export const MAX_DEV_SLOT = 19;
export const DEV_STACK_MODES = ['native', 'web'];

const API_PORT = 3011;
const NATIVE_PORT = 5172;
const WEB_PORT = 5173;
const SLOT_STRIDE = 100;
const LOCAL_TENANT_ID = 'tenant-local-1';

const origin = (port) => `http://localhost:${port}`;

function requireSlot(slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot > MAX_DEV_SLOT) {
    throw new Error(
      `Dev-stack slot must be an integer from 0 to ${MAX_DEV_SLOT}, got ${String(slot)}.`,
    );
  }
  return slot;
}

function requireMode(mode) {
  if (!DEV_STACK_MODES.includes(mode)) {
    throw new Error(
      `Dev-stack mode must be native or web, got ${String(mode)}.`,
    );
  }
  return mode;
}

export function devStack(slot) {
  const offset = requireSlot(slot) * SLOT_STRIDE;
  const apiPort = API_PORT + offset;
  const nativePort = NATIVE_PORT + offset;
  const webPort = WEB_PORT + offset;
  return {
    slot,
    apiPort,
    apiOrigin: origin(apiPort),
    nativePort,
    nativeOrigin: origin(nativePort),
    webPort,
    webOrigin: origin(webPort),
    nativeAuthScheme: `crystal-auth-dev-s${slot}`,
    nativeAppName: `Crystal Dev ${apiPort}`,
  };
}

export function frontendPort(stack, mode) {
  return requireMode(mode) === 'native' ? stack.nativePort : stack.webPort;
}

export function frontendOrigin(stack, mode) {
  return origin(frontendPort(stack, mode));
}

export function nativeDevIdentifier(stack, canonicalIdentifier) {
  return `${canonicalIdentifier}.dev.s${stack.slot}`;
}

export function devStackEnv(stack) {
  return { [DEV_STACK_ENV]: JSON.stringify(stack) };
}

/** The stack a launcher handed down, or slot 0 for a bare package command. */
export function currentDevStack(env = process.env) {
  const serialized = env[DEV_STACK_ENV];
  if (serialized === undefined || serialized === '') return devStack(0);
  let slot;
  try {
    slot = JSON.parse(serialized).slot;
  } catch {
    slot = undefined;
  }
  const stack = Number.isInteger(slot) ? devStack(slot) : undefined;
  if (stack === undefined || JSON.stringify(stack) !== serialized) {
    throw new Error(
      `${DEV_STACK_ENV} is set internally by pnpm native:dev / web:dev and is not valid here. Unset it and use --slot N on the launcher instead.`,
    );
  }
  return stack;
}

/** Host where the port is taken, or null when both loopback addresses are free. */
async function occupiedOn(port) {
  // On macOS a wildcard bind can succeed while a loopback listener already
  // owns this port. Probe the exact addresses Fastify/Vite use for localhost.
  for (const host of ['127.0.0.1', '::1']) {
    const probe = createServer();
    const busy = await new Promise((resolvePort, reject) => {
      probe.once('error', (error) =>
        error.code === 'EADDRINUSE' ? resolvePort(true) : reject(error),
      );
      probe.listen({ port, host }, () => probe.close(() => resolvePort(false)));
    });
    if (busy) return host;
  }
  return null;
}

export async function requireFreePort(port) {
  const host = await occupiedOn(port);
  if (host !== null) {
    throw new Error(
      `Port ${port} is occupied on ${host}. Stop the dev session using it (Ctrl+C), or pick another slot with --slot N.`,
    );
  }
}

function stackPorts(stack, mode) {
  return [stack.apiPort, frontendPort(stack, mode)];
}

export async function findFreeSlot(
  mode,
  isFree = async (port) => (await occupiedOn(port)) === null,
) {
  requireMode(mode);
  for (let slot = 0; slot <= MAX_DEV_SLOT; slot += 1) {
    const stack = devStack(slot);
    let free = true;
    for (const port of stackPorts(stack, mode)) {
      if (!(await isFree(port))) {
        free = false;
        break;
      }
    }
    if (free) return stack;
  }
  throw new Error(
    `No free dev-stack slot from 0 to ${MAX_DEV_SLOT}. Stop an existing dev session first.`,
  );
}

/** A forced --slot must be free as a whole; without one the first free slot wins. */
export async function resolveLauncherStack(mode, slot) {
  if (slot === undefined) return findFreeSlot(mode);
  const stack = devStack(slot);
  for (const port of stackPorts(stack, mode)) {
    const host = await occupiedOn(port);
    if (host !== null) {
      throw new Error(
        `Slot ${slot} is busy: port ${port} is occupied on ${host}. Stop the session using it, or omit --slot to pick a free slot.`,
      );
    }
  }
  return stack;
}

export function describeDevStack(stack, mode) {
  const parts = [
    `[${requireMode(mode)}:dev] slot ${stack.slot}`,
    `API :${stack.apiPort}`,
    `frontend :${frontendPort(stack, mode)}`,
  ];
  if (mode === 'native') parts.push(`app "${stack.nativeAppName}"`);
  return parts.join(' · ');
}

function rewriteOidcProviders(json, stack) {
  const providers = JSON.parse(json);
  if (!Array.isArray(providers)) {
    throw new Error('AUTH_OIDC_PROVIDERS_JSON must be a JSON array.');
  }
  return JSON.stringify(
    providers.map((provider) =>
      provider?.provider === 'local'
        ? {
            ...provider,
            redirectUri: `${stack.apiOrigin}/auth/oidc/local/callback`,
          }
        : provider,
    ),
  );
}

/** The server process env for one stack; the frontend origin feeds CORS and mailed links. */
export function serverEnv(stack, mode, env = process.env) {
  const frontend = frontendOrigin(stack, mode);
  const values = {
    PORT: String(stack.apiPort),
    BIND_ADDRESS: '127.0.0.1',
    CORS_ORIGINS: frontend,
    AUTH_APP_CONFIRM_URL: `${frontend}/auth/confirm`,
    AUTH_APP_RESET_URL: `${frontend}/auth/reset`,
    LOCAL_DOCUMENT_PROVISIONING_TENANT_ID: LOCAL_TENANT_ID,
  };
  if (mode === 'native') {
    values.AUTH_NATIVE_ORIGINS = 'tauri://localhost';
    values.AUTH_NATIVE_REDIRECT_URI = `${stack.nativeAuthScheme}://callback`;
    values.AUTH_OIDC_INSECURE_LOOPBACK_COOKIES = 'true';
  }
  if (env.AUTH_OIDC_PROVIDERS_JSON !== undefined) {
    values.AUTH_OIDC_PROVIDERS_JSON = rewriteOidcProviders(
      env.AUTH_OIDC_PROVIDERS_JSON,
      stack,
    );
  }
  return { ...values, ...devStackEnv(stack) };
}

const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

export function shellExports(values) {
  return Object.entries(values)
    .map(([key, value]) => `export ${key}=${shellQuote(value)}\n`)
    .join('');
}

/** Parses `--slot N` / `--slot=N`; other arguments are left to the caller. */
export function parseSlotArgument(args) {
  const { values } = parseArgs({
    args: [...args],
    options: { slot: { type: 'string' } },
    strict: false,
  });
  if (values.slot === undefined) return undefined;
  if (typeof values.slot !== 'string' || !/^\d+$/.test(values.slot)) {
    throw new Error('--slot expects a non-negative integer, e.g. --slot 1.');
  }
  return requireSlot(Number(values.slot));
}

function cliStack(slot, env) {
  const handedDown = currentDevStack(env);
  if (slot === undefined) return handedDown;
  if (env[DEV_STACK_ENV] && handedDown.slot !== slot) {
    throw new Error(
      `--slot ${slot} disagrees with the launcher's slot ${handedDown.slot}.`,
    );
  }
  return devStack(slot);
}

const USAGE = `Usage:
  node scripts/dev-stack.js shell --mode native|web [--slot N]
  node scripts/dev-stack.js describe --mode native|web [--slot N]`;

export function runCli(argv, env = process.env) {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: { mode: { type: 'string' }, slot: { type: 'string' } },
    strict: true,
  });
  if (command !== 'shell' && command !== 'describe') throw new Error(USAGE);
  const mode = requireMode(values.mode);
  const stack = cliStack(parseSlotArgument(rest), env);
  return command === 'shell'
    ? shellExports(serverEnv(stack, mode, env))
    : `${describeDevStack(stack, mode)}\n`;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    process.stdout.write(runCli(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
