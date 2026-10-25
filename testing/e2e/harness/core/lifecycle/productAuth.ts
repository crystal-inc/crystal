import { browser } from '@wdio/globals';

import { requireNativeRuntimeCommand } from '../../../services/nativeRuntime/runtimeCommands.ts';
import type { E2ETarget } from '../runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../wait.ts';

/**
 * The accessible names of the product's E2E auth bridge
 * (`packages/client/product/src/features/e2e-fixtures/E2EAuthBridge.tsx`). They are the whole
 * contract between the two: the harness never reaches into the product's modules.
 */
export const E2E_AUTH_CONTROL = {
  credentials: 'E2E account credentials',
  signIn: 'Sign in E2E account',
  refresh: 'Refresh E2E session',
  signOut: 'Sign out E2E account',
  status: 'E2E auth status',
} as const;

export type E2EAuthAction = 'sign-in' | 'refresh' | 'sign-out';
export type E2EAuthSessionState =
  | 'bootstrapping'
  | 'authenticated'
  | 'unauthenticated'
  | 'failed';

export type E2EAuthRequest =
  | Readonly<{
      id: number;
      action: E2EAuthAction;
      state: 'running' | 'succeeded';
    }>
  | Readonly<{
      id: number;
      action: E2EAuthAction;
      state: 'failed';
      error: string;
    }>;

export interface E2EAuthStatus {
  readonly session: E2EAuthSessionState;
  readonly request: E2EAuthRequest | null;
}

const SESSION_STATES: ReadonlySet<string> = new Set([
  'bootstrapping',
  'authenticated',
  'unauthenticated',
  'failed',
]);
const ACTIONS: ReadonlySet<string> = new Set([
  'sign-in',
  'refresh',
  'sign-out',
]);
const REQUEST_STATES: ReadonlySet<string> = new Set([
  'running',
  'succeeded',
  'failed',
]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseE2EAuthStatus(serialized: string): E2EAuthStatus {
  const value: unknown = JSON.parse(serialized);
  if (!isRecord(value) || !SESSION_STATES.has(String(value.session))) {
    throw new Error(
      `E2E auth status has no known session state: ${serialized}`,
    );
  }
  const session = value.session as E2EAuthSessionState;
  if (value.request === null) return { session, request: null };
  const request = value.request;
  if (
    !isRecord(request) ||
    typeof request.id !== 'number' ||
    !Number.isSafeInteger(request.id) ||
    !ACTIONS.has(String(request.action)) ||
    !REQUEST_STATES.has(String(request.state)) ||
    (request.state === 'failed' && typeof request.error !== 'string')
  ) {
    throw new Error(`E2E auth status has a malformed request: ${serialized}`);
  }
  return { session, request: request as unknown as E2EAuthRequest };
}

/**
 * The status once the request that followed `afterId` has settled, `null` while it has not.
 * A request the product reports as failed throws with the product's own reason, so a spec fails
 * on what went wrong rather than on a timeout.
 */
export function settledE2EAuthRequest(
  status: E2EAuthStatus,
  action: E2EAuthAction,
  afterId: number,
): E2EAuthStatus | null {
  const { request } = status;
  if (
    request === null ||
    request.id <= afterId ||
    request.state === 'running'
  ) {
    return null;
  }
  if (request.action !== action) {
    throw new Error(
      `E2E auth request ${request.id} settled as ${JSON.stringify(request.action)}, expected ${JSON.stringify(action)}`,
    );
  }
  if (request.state === 'failed') {
    throw new Error(
      `The product's E2E ${action} failed: ${request.error} (session ${status.session})`,
    );
  }
  return status;
}

interface TextInput {
  readonly name: string;
  readonly value: string;
}

/**
 * How the harness reaches the bridge. macOS goes through the native page runtime both profiles
 * register (Mac2 cannot run page script through WebDriver at all, and the embedded profile gets
 * the same deterministic path); the web page is reached with an ordinary script.
 */
interface ProductAuthDriver {
  activate(controlName: string, textInput: TextInput | null): Promise<void>;
  readStatus(): Promise<string>;
}

function nativeDriver(): ProductAuthDriver {
  return {
    async activate(controlName, textInput) {
      requireNativeRuntimeCommand(browser, 'crystalActivateAccessibleControl');
      await browser.crystalActivateAccessibleControl({
        controlName,
        textInput,
      });
    },
    async readStatus() {
      requireNativeRuntimeCommand(browser, 'crystalReadAccessibleControlValue');
      return (
        await browser.crystalReadAccessibleControlValue(E2E_AUTH_CONTROL.status)
      ).value;
    },
  };
}

function webDriver(): ProductAuthDriver {
  return {
    async activate(controlName, textInput) {
      await browser.execute(
        (name: string, input: TextInput | null) => {
          const byName = (label: string): HTMLElement => {
            const matches = document.querySelectorAll(
              `[aria-label=${JSON.stringify(label)}]`,
            );
            const element = matches[0];
            if (matches.length !== 1 || !(element instanceof HTMLElement)) {
              throw new Error(
                `Expected one control named ${JSON.stringify(label)}`,
              );
            }
            return element;
          };
          if (input !== null) {
            const field = byName(input.name);
            if (!(field instanceof HTMLInputElement)) {
              throw new Error(`${input.name} is not an input`);
            }
            field.value = input.value;
          }
          byName(name).click();
        },
        controlName,
        textInput,
      );
    },
    async readStatus() {
      return browser.execute((name: string) => {
        const element = document.querySelector(
          `[aria-label=${JSON.stringify(name)}]`,
        );
        if (!(element instanceof HTMLInputElement)) {
          throw new Error(`${name} is not mounted`);
        }
        return element.value;
      }, E2E_AUTH_CONTROL.status);
    },
  };
}

function driverFor(target: Readonly<E2ETarget>): ProductAuthDriver {
  if (target.os === 'macos') return nativeDriver();
  if (target.os === 'web') return webDriver();
  throw new Error(
    `The E2E auth bridge has no driver for target ${JSON.stringify(target.id)}`,
  );
}

async function observeStatus(
  driver: ProductAuthDriver,
): Promise<E2EAuthStatus> {
  return waitUntilValue(
    async () => {
      try {
        return observedValue(parseE2EAuthStatus(await driver.readStatus()));
      } catch (error: unknown) {
        // The bridge mounts with the application, which may still be loading.
        return retryableObservation(error);
      }
    },
    // A session still restoring from the host is not yet an answer to act on.
    (status) => status.session !== 'bootstrapping',
    { description: 'the E2E auth bridge', timeout: 30_000 },
  );
}

/** A cold webview may exist before its lazy auth bridge mounts. */
export async function waitForProductAuthReady(
  target: Readonly<E2ETarget>,
): Promise<E2EAuthStatus> {
  return observeStatus(driverFor(target));
}

async function runAction(
  target: Readonly<E2ETarget>,
  action: E2EAuthAction,
  controlName: string,
  textInput: TextInput | null,
): Promise<E2EAuthStatus> {
  const driver = driverFor(target);
  const before = await observeStatus(driver);
  const afterId = before.request?.id ?? 0;
  await driver.activate(controlName, textInput);
  const settled = await waitUntilValue(
    async () => {
      let status: E2EAuthStatus;
      try {
        status = parseE2EAuthStatus(await driver.readStatus());
      } catch (error: unknown) {
        return retryableObservation(error);
      }
      // Thrown, not retried: a failed request has already answered.
      return observedValue(settledE2EAuthRequest(status, action, afterId));
    },
    (settled) => settled !== null,
    { description: `the product's E2E ${action}`, timeout: 30_000 },
  );
  if (settled === null)
    throw new Error(`The product's E2E ${action} never settled`);
  return settled;
}

function expectSession(
  status: E2EAuthStatus,
  expected: E2EAuthSessionState,
  action: E2EAuthAction,
): void {
  if (status.session !== expected) {
    throw new Error(
      `After the product's E2E ${action} the session is ${status.session}, expected ${expected}`,
    );
  }
}

/**
 * Signs the application in with the run's account through the product's own sign-in, so the
 * session is kept exactly where the product keeps it — for the packaged app, the refresh token
 * in the Keychain through the host, which no request from outside the app can put there.
 */
export async function signInThroughProduct(
  target: Readonly<E2ETarget>,
  account: Readonly<{ email: string; password: string }>,
): Promise<void> {
  const status = await runAction(target, 'sign-in', E2E_AUTH_CONTROL.signIn, {
    name: E2E_AUTH_CONTROL.credentials,
    value: JSON.stringify({ email: account.email, password: account.password }),
  });
  expectSession(status, 'authenticated', 'sign-in');
}

/**
 * Proves the session through the product: a refresh spends what the product kept and reads the
 * session back from the server with what it issued.
 */
export async function refreshSessionThroughProduct(
  target: Readonly<E2ETarget>,
): Promise<void> {
  expectSession(
    await runAction(target, 'refresh', E2E_AUTH_CONTROL.refresh, null),
    'authenticated',
    'refresh',
  );
}

/** Signs out through the product, which revokes the session and forgets what it kept. */
export async function signOutThroughProduct(
  target: Readonly<E2ETarget>,
): Promise<void> {
  expectSession(
    await runAction(target, 'sign-out', E2E_AUTH_CONTROL.signOut, null),
    'unauthenticated',
    'sign-out',
  );
}
