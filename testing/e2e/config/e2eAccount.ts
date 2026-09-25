import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  E2ETestAccount,
  RunningAuthStack,
} from '../services/authStack/index.ts';
import { e2eRoot } from './paths.ts';
import { pageSessionForSpec } from './suites.ts';

/**
 * The launcher provisions the account once, in `onPrepare`, and hands it to the workers
 * through their environment: `@wdio/local-runner` 9.29.1 forks every worker with
 * `{ ...process.env, ... }` read at fork time, which is after `onPrepare` has finished.
 * The values exist only in this run's processes and are never written to disk.
 */
export const E2E_ACCOUNT_ENV = {
  apiOrigin: 'CRYSTAL_E2E_API_ORIGIN',
  email: 'CRYSTAL_E2E_ACCOUNT_EMAIL',
  password: 'CRYSTAL_E2E_ACCOUNT_PASSWORD',
  // A spec that walks sign-up through the UI reads the mail the server sent, exactly as the
  // provisioning step does, so it needs the same Mailpit the stack started.
  mailpitApiOrigin: 'CRYSTAL_E2E_MAILPIT_ORIGIN',
} as const;

export interface E2EAccountSession {
  readonly apiOrigin: string;
  readonly email: string;
  readonly password: string;
  readonly mailpitApiOrigin: string;
}

type SpecEntries = readonly (string | readonly string[])[];
type MutableEnvironment = Record<string, string | undefined>;

function specRelativePath(entry: string): string | undefined {
  const path = entry.startsWith('file:') ? fileURLToPath(entry) : entry;
  if (!isAbsolute(path)) return path.split(sep).join('/');
  const relativePath = relative(e2eRoot, path);
  if (relativePath.startsWith('..') || isAbsolute(relativePath)) {
    return undefined;
  }
  return relativePath.split(sep).join('/');
}

/**
 * Whether any spec these WDIO entries will run needs the page signed in with the E2E
 * account. It reads both shapes the question arrives in: the launcher's `config.specs`
 * (absolute paths, resettable groups, globs and `!` exclusions) and a worker's `specs`
 * (file URLs). Anything it cannot place under a known own-session directory counts as
 * needing the account, because a spurious sign-in costs a stack start while a missing one
 * fails every spec in the run.
 */
export function specEntriesNeedE2EAccount(entries: SpecEntries): boolean {
  return entries
    .flatMap((entry) => (typeof entry === 'string' ? [entry] : [...entry]))
    .filter((entry) => !entry.startsWith('!'))
    .some((entry) => {
      const relativePath = specRelativePath(entry);
      return (
        relativePath === undefined ||
        pageSessionForSpec(relativePath) === 'e2e-account'
      );
    });
}

export interface PrepareE2EAccountInput {
  readonly specs: SpecEntries;
  /** A cloud session cannot reach a stack bound to this machine's loopback. */
  readonly remote: boolean;
  /** Mutated in place: this is the launcher's `process.env` the workers inherit. */
  readonly env: MutableEnvironment;
  readonly start: () => Promise<RunningAuthStack>;
  readonly provision: (stack: RunningAuthStack) => Promise<E2ETestAccount>;
}

export interface PreparedE2EAccount {
  stop(): Promise<void>;
}

/**
 * Start the auth stack and create the run's account — or do nothing, when no spec in the
 * run is served by the static E2E server (a design-agent-only run brings its own stack and
 * must not require Docker for ours).
 */
export async function prepareE2EAccount(
  input: PrepareE2EAccountInput,
): Promise<PreparedE2EAccount | null> {
  if (!specEntriesNeedE2EAccount(input.specs)) return null;
  if (input.remote) {
    throw new Error(
      'This remote WebDriver session cannot sign in: the local auth stack listens on this machine\'s loopback and is unreachable from a cloud browser. Run the web target locally.',
    );
  }
  const stack = await input.start();
  try {
    const account = await input.provision(stack);
    input.env[E2E_ACCOUNT_ENV.apiOrigin] = stack.apiOrigin;
    input.env[E2E_ACCOUNT_ENV.email] = account.email;
    input.env[E2E_ACCOUNT_ENV.password] = account.password;
    input.env[E2E_ACCOUNT_ENV.mailpitApiOrigin] = stack.mailpitApiOrigin;
  } catch (error) {
    // The caller never receives a handle for a stack whose account failed, so its
    // onComplete cannot stop it: the stack this call started is released here or not at all.
    await stack.stop();
    throw error;
  }
  return { stop: () => stack.stop() };
}

export function readE2EAccount(
  env: Readonly<Record<string, string | undefined>> = process.env,
): E2EAccountSession {
  const apiOrigin = env[E2E_ACCOUNT_ENV.apiOrigin];
  const email = env[E2E_ACCOUNT_ENV.email];
  const password = env[E2E_ACCOUNT_ENV.password];
  const mailpitApiOrigin = env[E2E_ACCOUNT_ENV.mailpitApiOrigin];
  if (
    apiOrigin === undefined ||
    email === undefined ||
    password === undefined ||
    mailpitApiOrigin === undefined
  ) {
    const missing = Object.values(E2E_ACCOUNT_ENV).filter(
      (name) => env[name] === undefined,
    );
    throw new Error(
      `The E2E account was not handed to this worker (missing ${missing.join(', ')}). The target's onPrepare provisions it; run the suite through \`pnpm e2e:web\` or \`pnpm e2e:macos\`.`,
    );
  }
  return { apiOrigin, email, password, mailpitApiOrigin };
}
