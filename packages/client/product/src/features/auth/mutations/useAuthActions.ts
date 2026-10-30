import { flushSync } from 'react-dom';
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  PasswordAuthResult,
  SessionIssuingResult,
} from '../api/passwordAuthApi';
import { mapAuthError, type AuthErrorView } from '../core/authErrors';
import { useAuthServices } from '../core/authServices';

export type AuthActionResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; error: AuthErrorView }>;

const OK: AuthActionResult = Object.freeze({ ok: true });

const toActionResult = (result: PasswordAuthResult): AuthActionResult =>
  result.ok
    ? OK
    : Object.freeze({ ok: false, error: mapAuthError(result.code) });

/**
 * The ONE place a screen drives an auth action. Every failure comes back as the same
 * `AuthErrorView` shape, through `mapAuthError`.
 *
 * The client keeps no "signed in" flag of its own. A successful `signIn` or `confirm` hands what
 * the server issued to `session.establish()`, which reads the session through the same
 * `GET /auth/session` a cold start takes — so there is exactly one answer to "who is signed in",
 * whichever carrier the host uses.
 *
 * Every account change also clears the WHOLE query cache. Per-account queries such as
 * `profile.get` carry no user id in their key (the server resolves the subject from the session,
 * never from an id the client names), so an answer cached under one account is
 * indistinguishable, by key, from the next account's. `clear()` rather than a list of
 * per-account queries, because such a list is one more place every future server-backed feature
 * would have to remember; product data lives in IndexedDB, so the cost is one refetch.
 */
export function useAuthActions() {
  const { session, api, transitions } = useAuthServices();
  const queryClient = useQueryClient();

  return useMemo(() => {
    const changeAccount = async <T>(change: () => Promise<T>): Promise<T> => {
      if (!transitions) return change();
      flushSync(() => transitions.begin());
      try {
        await transitions.beforeChange();
        return await change();
      } finally {
        transitions.afterChange();
      }
    };
    /**
     * Reads the session the server just created. Answered as a failure when the session did not
     * come up after all — e.g. the browser refused the cookie, or the host could not keep the
     * token — so a screen never reports a sign-in that left nobody signed in.
     */
    const openSession = async (
      result: SessionIssuingResult,
    ): Promise<AuthActionResult> => {
      if (!result.ok) return toActionResult(result);
      await changeAccount(async () => {
        queryClient.clear();
        await session.establish(result.issued);
      });
      return session.getSnapshot().status === 'authenticated'
        ? OK
        : Object.freeze({ ok: false, error: mapAuthError(null) });
    };

    const providerSignIn = api.providerSignIn();

    return {
      completeBrowserProviderSignIn: async (
        signal: AbortSignal,
      ): Promise<AuthActionResult> => {
        if (signal.aborted)
          return {
            ok: false,
            error: mapAuthError('AUTH_PROVIDER_SIGN_IN_ABANDONED'),
          };
        queryClient.clear();
        // The popup returning says nothing about identity. Only the verified cookie
        // session may let AuthBoundary resume the opener's original destination.
        await changeAccount(() => session.bootstrap());
        return session.getSnapshot().status === 'authenticated'
          ? OK
          : {
              ok: false,
              error: mapAuthError('AUTH_PROVIDER_SIGN_IN_ABANDONED'),
            };
      },
      register: async (input: { email: string; displayName: string }) =>
        toActionResult(await api.register(input)),
      confirm: async (input: { token: string; password: string }) =>
        openSession(await api.confirm(input)),
      signIn: async (input: { email: string; password: string }) =>
        openSession(await api.signIn(input)),
      /**
       * Signs in with a server-published provider inside the app, or `null` where the host has no
       * such flow — the screen then links to the provider's `startUrl` and the server's redirect
       * brings the session back as a cookie.
       */
      signInWithProvider:
        providerSignIn === null
          ? null
          : async (startUrl: string) =>
              openSession(await providerSignIn(startUrl)),
      forgotPassword: async (email: string) =>
        toActionResult(await api.forgotPassword(email)),
      resetPassword: async (input: { token: string; newPassword: string }) =>
        toActionResult(await api.resetPassword(input)),
      resendVerification: async (email: string) =>
        toActionResult(await api.resendVerification(email)),
      /**
       * The session drops its authority before it tells the server, and the cache is cleared
       * whether or not the server heard: this device no longer speaks for the account either
       * way, and a failure is reported so the screen can say the revocation did not land.
       */
      signOut: async (): Promise<AuthActionResult> => {
        try {
          await changeAccount(() => session.signOut());
          return OK;
        } catch {
          return Object.freeze({ ok: false, error: mapAuthError(null) });
        } finally {
          queryClient.clear();
        }
      },
    };
  }, [api, queryClient, session, transitions]);
}
