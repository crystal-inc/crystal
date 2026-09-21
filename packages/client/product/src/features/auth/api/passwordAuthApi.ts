import { env } from '@/env';
import {
  parseAuthProviders,
  type BrowserAuthProvider,
} from '../authSession';

/**
 * `code` is the server's own `{ error: <code> }` whenever it sent one, so a screen maps exactly
 * what the server decided. The two codes minted here — `AUTH_NETWORK_UNAVAILABLE` and
 * `AUTH_HTTP_<status>` — cover the answers the server never shaped (no connection, a proxy's
 * HTML error page).
 */
export type PasswordAuthResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; code: string }>;

export type ProviderListResult =
  | Readonly<{ ok: true; providers: readonly BrowserAuthProvider[] }>
  | Readonly<{ ok: false; code: string }>;

export interface PasswordAuthApi {
  /** No password: the owner of the mailbox chooses it on the confirmation page. */
  register(input: { email: string; displayName: string }): Promise<PasswordAuthResult>;
  /** Spends the mailed token, sets the password and leaves a session cookie behind. */
  confirm(input: { token: string; password: string }): Promise<PasswordAuthResult>;
  signIn(input: { email: string; password: string }): Promise<PasswordAuthResult>;
  forgotPassword(email: string): Promise<PasswordAuthResult>;
  resetPassword(input: { token: string; newPassword: string }): Promise<PasswordAuthResult>;
  resendVerification(email: string): Promise<PasswordAuthResult>;
  listProviders(): Promise<ProviderListResult>;
}

type BrowserFetch = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

const NETWORK_UNAVAILABLE = Object.freeze({
  ok: false,
  code: 'AUTH_NETWORK_UNAVAILABLE',
}) satisfies PasswordAuthResult;
const OK = Object.freeze({ ok: true }) satisfies PasswordAuthResult;

async function serverCode(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === 'object') {
      const code = (body as Record<string, unknown>).error;
      if (typeof code === 'string' && code.length > 0 && code.length <= 128) {
        return code;
      }
    }
  } catch {
    // Not JSON: the answer came from something in front of the server, not the server itself.
  }
  return `AUTH_HTTP_${response.status}`;
}

/**
 * The password routes, spoken exactly as the server expects them. Every request carries
 * `credentials: 'include'`: the API is on another origin in development and in the native shell,
 * and without it the browser would neither keep the session cookie `sign-in` and `confirm` set
 * nor send it back — a sign-in that "succeeds" and leaves nobody signed in.
 *
 * Nothing here holds session state. A successful `signIn` or `confirm` only leaves a cookie; the
 * caller then reads the session through `BrowserAuthSession.bootstrap()`, the one path that
 * decides who is signed in.
 */
export function createPasswordAuthApi(
  input: Readonly<{ baseUrl: string; fetch?: BrowserFetch }>,
): PasswordAuthApi {
  const fetchRequest = input.fetch ?? globalThis.fetch;

  const request = async (
    path: string,
    init: RequestInit,
  ): Promise<Response | null> => {
    try {
      return await fetchRequest(`${input.baseUrl}${path}`, {
        ...init,
        credentials: 'include',
      });
    } catch {
      return null;
    }
  };

  const post = async (
    path: string,
    body: Record<string, string>,
  ): Promise<PasswordAuthResult> => {
    const response = await request(`/auth/password/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response === null) return NETWORK_UNAVAILABLE;
    return response.ok
      ? OK
      : Object.freeze({ ok: false, code: await serverCode(response) });
  };

  const api: PasswordAuthApi = {
    register: ({ email, displayName }) => post('register', { email, displayName }),
    confirm: ({ token, password }) => post('confirm', { token, password }),
    signIn: ({ email, password }) => post('sign-in', { email, password }),
    forgotPassword: (email) => post('forgot', { email }),
    resetPassword: ({ token, newPassword }) => post('reset', { token, newPassword }),
    resendVerification: (email) => post('resend-verification', { email }),
    async listProviders(): Promise<ProviderListResult> {
      const response = await request('/auth/providers', { method: 'GET' });
      if (response === null) return NETWORK_UNAVAILABLE;
      if (!response.ok) {
        return Object.freeze({ ok: false, code: await serverCode(response) });
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      const providers =
        body && typeof body === 'object'
          ? parseAuthProviders((body as Record<string, unknown>).providers)
          : null;
      return providers === null
        ? Object.freeze({ ok: false, code: 'AUTH_PROVIDERS_INVALID' })
        : Object.freeze({ ok: true, providers });
    },
  };
  return Object.freeze(api);
}

export const passwordAuthApi = createPasswordAuthApi({
  baseUrl: env.VITE_API_URL,
});
