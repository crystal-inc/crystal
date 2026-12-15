// The one owner of local dev-stack ports, origins and native dev identity.
// Slot n moves every port by 100·n; slot 0 is the historical 3011/5172/5173.
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BENCH_WORKSPACES_DIR } from './bench-workspaces.ts';

export type DevStackMode = 'native' | 'web';

export interface DevStack {
  readonly slot: number;
  readonly apiPort: number;
  readonly apiOrigin: string;
  readonly nativePort: number;
  readonly nativeOrigin: string;
  readonly webPort: number;
  readonly webOrigin: string;
  readonly nativeAuthScheme: string;
  readonly nativeAppName: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Internal handoff from the root launchers to their children. Never set by hand. */
export const DEV_STACK_ENV = 'CRYSTAL_DEV_STACK';
export const MAX_DEV_SLOT = 19;
export const DEV_STACK_MODES: readonly DevStackMode[] = ['native', 'web'];

const API_PORT = 3011;
const NATIVE_PORT = 5172;
const WEB_PORT = 5173;
const SLOT_STRIDE = 100;
const LOCAL_TENANT_ID = 'tenant-local-1';
/**
 * Signs invitation links of a loopback-only dev server. Not a secret: it
 * protects nothing beyond this machine's own development database.
 */
const LOCAL_INVITATION_DELIVERY_KEY =
  '6c6f63616c2d6465762d696e7669746174696f6e2d64656c69766572792d6b31';

const origin = (port: number): string => `http://localhost:${port}`;

function requireSlot(slot: number): number {
  if (!Number.isInteger(slot) || slot < 0 || slot > MAX_DEV_SLOT) {
    throw new Error(
      `Dev-stack slot must be an integer from 0 to ${MAX_DEV_SLOT}, got ${String(slot)}.`,
    );
  }
  return slot;
}

function requireMode(mode: unknown): DevStackMode {
  if (!DEV_STACK_MODES.includes(mode as DevStackMode)) {
    throw new Error(
      `Dev-stack mode must be native or web, got ${String(mode)}.`,
    );
  }
  return mode as DevStackMode;
}

export function devStack(slot: number): DevStack {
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
    nativeAppName: `Crystal ${apiPort}`,
  };
}

export function frontendPort(stack: DevStack, mode: DevStackMode): number {
  return requireMode(mode) === 'native' ? stack.nativePort : stack.webPort;
}

export function frontendOrigin(stack: DevStack, mode: DevStackMode): string {
  return origin(frontendPort(stack, mode));
}

export function nativeDevIdentifier(
  stack: DevStack,
  canonicalIdentifier: string,
): string {
  return `${canonicalIdentifier}.dev.s${stack.slot}`;
}

/**
 * The deep-link scheme a development app registers and its frontend expects: always the slot's
 * own, even against the hosted API, which returns a sign-in to the scheme the app names. Sharing
 * the release `crystal-auth` let macOS hand a callback to whichever installed Crystal it picked.
 */
export function nativeDevAuthScheme(stack: DevStack): string {
  return stack.nativeAuthScheme;
}

export function devStackEnv(
  stack: DevStack,
): Record<typeof DEV_STACK_ENV, string> {
  return { [DEV_STACK_ENV]: JSON.stringify(stack) };
}

/** The stack a launcher handed down, or slot 0 for a bare package command. */
export function currentDevStack(env: Env = process.env): DevStack {
  const serialized = env[DEV_STACK_ENV];
  if (serialized === undefined || serialized === '') return devStack(0);
  let slot: unknown;
  try {
    slot = (JSON.parse(serialized) as { slot?: unknown }).slot;
  } catch {
    slot = undefined;
  }
  const stack = Number.isInteger(slot) ? devStack(slot as number) : undefined;
  if (stack === undefined || JSON.stringify(stack) !== serialized) {
    throw new Error(
      `${DEV_STACK_ENV} is set internally by pnpm native:dev / web:dev and is not valid here. Unset it and use --slot N on the launcher instead.`,
    );
  }
  return stack;
}

/** Host where the port is taken, or null when both loopback addresses are free. */
async function occupiedOn(port: number): Promise<string | null> {
  // On macOS a wildcard bind can succeed while a loopback listener already
  // owns this port. Probe the exact addresses Fastify/Vite use for localhost.
  for (const host of ['127.0.0.1', '::1']) {
    const probe = createServer();
    const busy = await new Promise<boolean>((resolvePort, reject) => {
      probe.once('error', (error: NodeJS.ErrnoException) =>
        error.code === 'EADDRINUSE' ? resolvePort(true) : reject(error),
      );
      probe.listen({ port, host }, () => probe.close(() => resolvePort(false)));
    });
    if (busy) return host;
  }
  return null;
}

export async function requireFreePort(port: number): Promise<void> {
  const host = await occupiedOn(port);
  if (host !== null) {
    throw new Error(
      `Port ${port} is occupied on ${host}. Stop the dev session using it (Ctrl+C), or pick another slot with --slot N.`,
    );
  }
}

function stackPorts(stack: DevStack, mode: DevStackMode): number[] {
  return [stack.apiPort, frontendPort(stack, mode)];
}

export async function findFreeSlot(
  mode: DevStackMode,
  isFree: (port: number) => Promise<boolean> = async (port) =>
    (await occupiedOn(port)) === null,
): Promise<DevStack> {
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
export async function resolveLauncherStack(
  mode: DevStackMode,
  slot: number | undefined,
): Promise<DevStack> {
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

export function describeDevStack(stack: DevStack, mode: DevStackMode): string {
  const parts = [
    `[${requireMode(mode)}:dev] slot ${stack.slot}`,
    `API :${stack.apiPort}`,
    `frontend :${frontendPort(stack, mode)}`,
  ];
  if (mode === 'native') parts.push(`app "${stack.nativeAppName}"`);
  return parts.join(' · ');
}

/**
 * How every development client reads the dev server: its catalog and its
 * document sync. The hosted release and the Teams E2E builds use the same pair;
 * a client on a local catalog cannot open its own files once the server has
 * moved the account to catalog v2.
 */
export const DEV_CLIENT_CATALOG_ENV = {
  VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
  VITE_HOSTED_WORKSPACE_CATALOG: 'true',
} as const;

/** The dev frontend proxies API routes, so public links and requests share one origin. */
export function serverEnv(
  stack: DevStack,
  mode: DevStackMode,
): Record<string, string> {
  const frontend = frontendOrigin(stack, mode);
  const values: Record<string, string> = {
    PORT: String(stack.apiPort),
    BIND_ADDRESS: '127.0.0.1',
    API_PUBLIC_ORIGIN: frontend,
    LOCAL_DOCUMENT_PROVISIONING_TENANT_ID: LOCAL_TENANT_ID,
    // The development clients read the server catalog, and an account the
    // server has moved to catalog v2 lists its Drafts and Teams through it.
    TEAMS_CATALOG_V2: 'true',
    INVITATION_DELIVERY_KEY: LOCAL_INVITATION_DELIVERY_KEY,
    // Each local account gets the bench scenes as a Performance project.
    LOCAL_BENCH_WORKSPACES_DIR: BENCH_WORKSPACES_DIR,
    // Analytics a development server exports (when `.env.local` turns the export on) is filed
    // under `development`, never mixed into production's dashboards.
    ANALYTICS_ENVIRONMENT: 'development',
    // The largest bench scene (modern-100k, ~136 MiB) is over the production
    // document limit of 128 MiB; a development server stores it anyway.
    DOCUMENT_MAX_MIB: '256',
    // Every stack shares one database and so one agent turn queue: a stack's
    // worker runs only the turns its own API created, and no other stack's.
    AGENT_WORKER_SCOPE: `dev-${stack.apiPort}`,
    // A provider returns to the stack that started its sign-in. These publish nothing on their
    // own: the server shows Google or GitHub only when `.env.local` also holds its client id. Apple
    // accepts no localhost callback, so a stack never sets one for it.
    AUTH_GOOGLE_REDIRECT_URI: `http://localhost:${stack.apiPort}/auth/oidc/google/callback`,
    AUTH_GITHUB_REDIRECT_URI: `http://localhost:${stack.apiPort}/auth/oidc/github/callback`,
  };
  if (mode === 'native') {
    values.AUTH_NATIVE_ORIGINS = 'tauri://localhost';
    values.AUTH_NATIVE_REDIRECT_URI = `${stack.nativeAuthScheme}://callback`;
    values.AUTH_OIDC_INSECURE_LOOPBACK_COOKIES = 'true';
  }
  return { ...values, ...devStackEnv(stack) };
}

const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", "'\\''")}'`;

export function shellExports(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([key, value]) => `export ${key}=${shellQuote(value)}\n`)
    .join('');
}

/** Parses `--slot N` / `--slot=N`; other arguments are left to the caller. */
export function parseSlotArgument(args: readonly string[]): number | undefined {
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

function cliStack(slot: number | undefined, env: Env): DevStack {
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
  tsx scripts/dev-stack.ts shell --mode native|web [--slot N]
  tsx scripts/dev-stack.ts describe --mode native|web [--slot N]`;

export function runCli(
  argv: readonly string[],
  env: Env = process.env,
): string {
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
    ? shellExports(serverEnv(stack, mode))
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
