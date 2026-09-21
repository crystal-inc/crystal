import { env } from '@/env';
import {
  parseAuthProviders,
  type BrowserAuthProvider,
} from '../authSession';
import {
  carrierRequestCredentials,
  COOKIE_SESSION_CARRIER,
  hostSessionCarrier,
  type ResolveSessionCarrier,
} from '../sessionCarrier';

/**
 * `code` is the server's own `{ error: <code> }` whenever it sent one, so a screen maps exactly
 * what the server decided. The two codes minted here — `AUTH_NETWORK_UNAVAILABLE` and
 * `AUTH_HTTP_<status>` — cover the answers the server never shaped (no connection, a proxy's
 * HTML error page).
 */
export type PasswordAuthResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; code: string }>;

/**
 * A sign-in or confirmation that the server answered with a session. `issued` is that answer's
 * body, handed on untouched to `BrowserAuthSession.establish` — the session, not this API,
 * decides what of it to keep (for a bearer carrier: the token pair).
 */
export type SessionIssuingResult =
  | Readonly<{ ok: true; issued: unknown }>
  | Readonly<{ ok: false; code: string }>;

export type ProviderListResult =
  | Readonly<{ ok: true; providers: readonly BrowserAuthProvider[] }>
  | Readonly<{ ok: false; code: string }>;

export interface PasswordAuthApi {
  /** No password: the owner of the mailbox chooses it on the confirmation page. */
  register(input: { email: string; displayName: string }): Promise<PasswordAuthResult>;
  /** Spends the mailed token, sets the password and issues a session. */
  confirm(input: { token: string; password: string }): Promise<SessionIssuingResult>;
  signIn(input: { email: string; password: string }): Promise<SessionIssuingResult>;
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
 * The password routes, spoken exactly as the server expects them. On a cookie carrier every
 * request carries `credentials: 'include'`: the API is on another origin in development, and
 * without it the browser would neither keep the session cookie `sign-in` and `confirm` set nor
 * send it back — a sign-in that "succeeds" and leaves nobody signed in. On a bearer carrier none
 * does: the server answers a native origin with the token pair in the body instead of a cookie,
 * and refuses a credentialed request from it.
 *
 * Nothing here holds session state. A successful `signIn` or `confirm` returns what the server
 * issued; the caller opens it through `BrowserAuthSession.establish()`, the one path that decides
 * who is signed in.
 */
export function createPasswordAuthApi(
  input: Readonly<{
    baseUrl: string;
    fetch?: BrowserFetch;
    /** Defaults to the cookie carrier, as a session built without a host does. */
    sessionCarrier?: ResolveSessionCarrier | undefined;
  }>,
): PasswordAuthApi {
  const fetchRequest = input.fetch ?? globalThis.fetch;
  const carrier = input.sessionCarrier ?? (() => COOKIE_SESSION_CARRIER);

  const request = async (
    path: string,
    init: RequestInit,
  ): Promise<Response | null> => {
    try {
      return await fetchRequest(`${input.baseUrl}${path}`, {
        ...init,
        credentials: carrierRequestCredentials(carrier()),
      });
    } catch {
      return null;
    }
  };

  const send = (path: string, body: Record<string, string>) =>
    request(`/auth/password/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const post = async (
    path: string,
    body: Record<string, string>,
  ): Promise<PasswordAuthResult> => {
    const response = await send(path, body);
    if (response === null) return NETWORK_UNAVAILABLE;
    return response.ok
      ? OK
      : Object.freeze({ ok: false, code: await serverCode(response) });
  };

  const issue = async (
    path: string,
    body: Record<string, string>,
  ): Promise<SessionIssuingResult> => {
    const response = await send(path, body);
    if (response === null) return NETWORK_UNAVAILABLE;
    if (!response.ok) {
      return Object.freeze({ ok: false, code: await serverCode(response) });
    }
    let issued: unknown = null;
    try {
      issued = await response.json();
    } catch {
      // A body the session cannot read: `establish` then fails closed rather than guessing.
    }
    return Object.freeze({ ok: true, issued });
  };

  const api: PasswordAuthApi = {
    register: ({ email, displayName }) => post('register', { email, displayName }),
    confirm: ({ token, password }) => issue('confirm', { token, password }),
    signIn: ({ email, password }) => issue('sign-in', { email, password }),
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
  sessionCarrier: hostSessionCarrier,
});
