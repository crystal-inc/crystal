import {
  specEntriesUseTeams,
  specEntriesUseDocumentTransportFault,
} from './suites.ts';
import { SevereServiceError } from 'webdriverio';

import {
  signInThroughProduct,
  signOutThroughProduct,
} from '../harness/core/lifecycle/productAuth.ts';
import type { E2ETarget } from '../harness/core/runtime/target.ts';
import {
  provisionTestAccount,
  startAuthStack,
} from '../services/authStack/index.ts';
import { readE2EAccount, specEntriesNeedE2EAccount } from './e2eAccount.ts';
import {
  createNativeAccountLifecycle,
  type NativeAccountLifecycle,
} from './nativeAccount.ts';
import { forgetNativeRefreshToken } from './nativeKeychain.ts';
import { NATIVE_E2E_PROFILE } from './nativeE2EArtifact.ts';

/**
 * The launcher half for a macOS profile: the run's auth stack and account, with the packaged
 * app's Keychain entry, keyed by the worktree's persistent development identifier, emptied
 * before the app first launches and again after the run.
 */
export function nativeAccountLifecycle({
  volatileSession = false,
} = {}): NativeAccountLifecycle {
  let teams = false;
  let nativeProvider = false;
  let documentTransportFault = false;
  let diagnosticCount = 0;
  let diagnosticBytes = 0;
  const lifecycle = createNativeAccountLifecycle({
    // Both macOS profiles drive an app on this machine; a cloud session is refused earlier.
    remote: false,
    env: process.env,
    start: () =>
      startAuthStack({
        teams,
        nativeProvider,
        documentTransportFault,
        localOidc: nativeProvider,
        // One JSON line per request for the whole run; a failed start reports its own tail.
        log: (line) => {
          if (!line.startsWith('server stdout:')) {
            console.log(`[auth stack] ${line}`);
            return;
          }
          // Optional run diagnostics project only request/status scalars. Never
          // copy raw messages, errors, headers or credential-bearing protocols.
          if (
            process.env.CRYSTAL_E2E_NATIVE_API_DIAGNOSTICS !== '1' ||
            diagnosticCount >= 512 ||
            diagnosticBytes >= 256 * 1024
          )
            return;
          try {
            const value: unknown = JSON.parse(
              line.slice('server stdout: '.length),
            );
            if (!value || typeof value !== 'object') return;
            const req = Reflect.get(value, 'req');
            const res = Reflect.get(value, 'res');
            const rawUrl =
              req && typeof req === 'object'
                ? Reflect.get(req, 'url')
                : undefined;
            const pathname =
              typeof rawUrl === 'string'
                ? new URL(rawUrl, 'http://localhost').pathname
                : undefined;
            const safeScalar = (object: object, key: string) => {
              const field: unknown = Reflect.get(object, key);
              return typeof field === 'number' ||
                (typeof field === 'string' &&
                  /^[a-zA-Z0-9_.:-]{1,96}$/.test(field))
                ? field
                : undefined;
            };
            const record = {
              level: safeScalar(value, 'level'),
              time: safeScalar(value, 'time'),
              reqId: safeScalar(value, 'reqId'),
              method:
                req && typeof req === 'object'
                  ? safeScalar(req, 'method')
                  : undefined,
              path: pathname?.replace(/\/[a-zA-Z0-9_-]{16,}/g, '/:id'),
              status:
                res && typeof res === 'object'
                  ? safeScalar(res, 'statusCode')
                  : undefined,
              durationMs: safeScalar(value, 'responseTime'),
              event: safeScalar(value, 'event'),
              code: safeScalar(value, 'code'),
              frameKind: safeScalar(value, 'frameKind'),
            };
            const serialized = JSON.stringify(record);
            diagnosticCount++;
            diagnosticBytes += Buffer.byteLength(serialized);
            console.log(`[native API diagnostic] ${serialized}`);
          } catch {
            /* Unstructured log lines are deliberately omitted. */
          }
        },
      }),
    // `CRYSTAL_E2E_ACCOUNT_EDITION=free` signs the run in as a Free account,
    // whose files live in the native local library instead of the server.
    provision: (stack) =>
      process.env.CRYSTAL_E2E_ACCOUNT_EDITION === 'free'
        ? provisionTestAccount(stack, {
            edition: 'free',
            completeOnboarding: true,
          })
        : provisionTestAccount(stack),
    forgetKeychainSession: async () => {
      if (volatileSession) return;
      const outcome = await forgetNativeRefreshToken(
        NATIVE_E2E_PROFILE.identifier,
      );
      // Said out loud because after a run 'removed' means the product's own sign-out did not
      // get to clear it: the backstop did.
      console.log(
        `[native keychain] ${NATIVE_E2E_PROFILE.identifier}: refresh token ${outcome === 'removed' ? 'removed by the backstop' : 'already absent'}`,
      );
    },
  });
  return {
    async prepare(specs) {
      try {
        teams = specEntriesUseTeams(specs);
        documentTransportFault = specEntriesUseDocumentTransportFault(specs);
        nativeProvider = specs
          .flatMap((spec) => (typeof spec === 'string' ? [spec] : [...spec]))
          .some((spec) =>
            spec.replaceAll('\\', '/').endsWith('/teams/native-links.e2e.ts'),
          );
        await lifecycle.prepare(specs);
      } catch (error) {
        // WDIO logs and swallows an ordinary onPrepare error and starts the workers anyway; only
        // a SevereServiceError stops the run before every spec fails on its own.
        throw new SevereServiceError(
          `E2E auth stack: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
    complete: () => lifecycle.complete(),
  };
}

export interface NativeSessionWorkerHooks {
  /** From the worker's `before`: which specs this worker runs. */
  rememberSpecs(specs: readonly string[]): void;
  /** From `beforeSuite`: signs in once, before the worker's first test. */
  ensureSignedIn(): Promise<void>;
  /** From `after`: signs out through the product, which forgets the kept token. */
  signOut(): Promise<void>;
}

/**
 * The worker half: the packaged app is signed in through the product itself, because only the
 * product can keep the bearer session where the app will look for it (the Keychain, through the
 * host). It runs from `beforeSuite` rather than `before`: WDIO runs every `before` hook
 * concurrently, and the native runtime service registers the page-runtime commands this needs in
 * its own `before`.
 */
export function nativeSessionWorkerHooks(
  target: Readonly<E2ETarget>,
): NativeSessionWorkerHooks {
  let specs: readonly string[] = [];
  let signedIn: Promise<void> | null = null;
  return {
    rememberSpecs(next) {
      specs = next;
    },
    async ensureSignedIn() {
      if (!specEntriesNeedE2EAccount(specs)) return;
      signedIn ??= signInThroughProduct(target, readE2EAccount());
      await signedIn;
    },
    async signOut() {
      if (signedIn === null) return;
      const attempt = signedIn;
      signedIn = null;
      // A sign-in that never completed kept nothing to sign out of; the launcher's Keychain
      // backstop covers whatever it may have written.
      if (
        !(await attempt.then(
          () => true,
          () => false,
        ))
      )
        return;
      await signOutThroughProduct(target);
    },
  };
}
