import { browser } from '@wdio/globals';

interface SignInObservation {
  readonly signIn: number;
  readonly session: number;
  readonly networkError: string | null;
}

/**
 * Signs the PAGE in, not the test runner: the request is a fetch made by the application's own
 * origin, so the browser stores the HttpOnly session cookie through its normal cookie jar. Nothing
 * in the server accepts anything but this real session — there is no test-only path to it.
 */
export async function signInPage(
  input: Readonly<{ apiOrigin: string; email: string; password: string }>,
): Promise<void> {
  await browser.url('/');
  const result: SignInObservation = await browser.execute(
    async (apiOrigin: string, email: string, password: string) => {
      // A fetch that never reaches an HTTP answer rejects instead of returning a status.
      // Reported as status 0 plus the message, so the failure below can say it was the
      // network or CORS rather than the credentials.
      try {
        const signIn = await fetch(`${apiOrigin}/auth/password/sign-in`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const session = await fetch(`${apiOrigin}/auth/session`, {
          credentials: 'include',
        });
        return {
          signIn: signIn.status,
          session: session.status,
          networkError: null,
        };
      } catch (error) {
        return {
          signIn: 0,
          session: 0,
          networkError: error instanceof Error ? error.message : String(error),
        };
      }
    },
    input.apiOrigin,
    input.email,
    input.password,
  );
  if (result.networkError !== null) {
    throw new Error(
      `E2E sign-in never reached ${input.apiOrigin}: ${result.networkError}. That is the network or CORS (the page origin must match the server's API_PUBLIC_ORIGIN with credentials allowed, and the server must be reachable from the browser), not the password.`,
    );
  }
  if (result.signIn !== 200 || result.session !== 200) {
    throw new Error(
      `E2E sign-in failed: sign-in ${result.signIn}, session ${result.session}`,
    );
  }
}
