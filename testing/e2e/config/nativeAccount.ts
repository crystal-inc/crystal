import {
  prepareE2EAccount,
  type PrepareE2EAccountInput,
  type PreparedE2EAccount,
} from './e2eAccount.ts';

export interface NativeAccountLifecycleInput extends Omit<
  PrepareE2EAccountInput,
  'specs'
> {
  /**
   * Removes the packaged app's kept refresh token. The app runs under the worktree's persistent
   * development identifier, so its Keychain entry is the developer's, not the run's.
   */
  readonly forgetKeychainSession: () => Promise<unknown>;
}

export interface NativeAccountLifecycle {
  /** The launcher's `onPrepare`: before any app process exists. */
  prepare(specs: PrepareE2EAccountInput['specs']): Promise<void>;
  /** The launcher's `onComplete`, which WDIO also runs after a red run. */
  complete(): Promise<void>;
}

/**
 * The launcher half of a native run's account: the same auth stack and account the web target
 * prepares, bracketed by an empty Keychain on both sides.
 *
 * Before: a session left by an earlier run that was killed would be resumed by the app at launch,
 * against a server that no longer exists — the run must start signed out, like a new install.
 * After: the worker signs out through the product, which clears the entry through the app's own
 * `clear_refresh_token`; this is the backstop for the run where the app or the worker died first.
 */
export function createNativeAccountLifecycle(
  input: NativeAccountLifecycleInput,
): NativeAccountLifecycle {
  const { forgetKeychainSession, ...account } = input;
  let prepared: PreparedE2EAccount | null = null;
  return {
    async prepare(specs) {
      await forgetKeychainSession();
      prepared = await prepareE2EAccount({ ...account, specs });
    },
    async complete() {
      try {
        await prepared?.stop();
      } finally {
        prepared = null;
        await forgetKeychainSession();
      }
    },
  };
}
