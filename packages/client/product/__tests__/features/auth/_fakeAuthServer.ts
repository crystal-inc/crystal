import type { BrowserAuthProvider } from '@/features/auth/authSession';
import { pkceChallenge } from '@/features/auth/pkce';

/**
 * An in-memory stand-in for the server's password and session routes, mocked at the one real I/O
 * boundary the auth feature has: `fetch`.
 *
 * It models the BROWSER's cookie jar as well as the server, because that is where
 * `credentials: 'include'` actually matters: a cross-origin request made without it neither
 * stores the session cookie a response sets nor sends the one the jar holds. Tests can then
 * assert on the resulting state (is there a session?) instead of on how `fetch` was called.
 *
 * `origin: 'native'` models a caller the server classifies as a native shell instead: sign-in and
 * confirmation answer with a token pair in the body and set no cookie, the session is read with
 * `Authorization: Bearer`, and the refresh token rotates through `/auth/native/refresh` with the
 * server's reuse detection — a spent token revokes its whole family. The server's CORS answer to a
 * native origin carries no credentials, so a credentialed request is refused like the webview
 * would refuse it.
 */

export const BASE_URL = 'https://api.test';
const MIN_PASSWORD_LENGTH = 12;

interface Account {
  readonly userId: string;
  readonly email: string;
  displayName: string;
  password: string | null;
  verified: boolean;
}

export interface MailedLink {
  readonly kind: 'confirm' | 'reset';
  readonly email: string;
  readonly token: string;
}

export function createFakeAuthServer(
  options: Readonly<{
    providers?: readonly BrowserAuthProvider[];
    origin?: 'browser' | 'native';
  }> = {},
) {
  const providers = options.providers ?? [];
  const native = options.origin === 'native';
  const accessTokens = new Map<string, string>();
  const refreshTokens = new Map<
    string,
    { sessionId: string; spent: boolean }
  >();
  const refreshResults = new Map<
    string,
    { attemptId: string; replacement: string; response: Response }
  >();
  // One-time provider sign-in codes, each bound to the PKCE challenge the start URL carried.
  const nativeCodes = new Map<
    string,
    { account: Account; challenge: string }
  >();
  const accounts = new Map<string, Account>();
  const sessions = new Map<string, Account>();
  const confirmTokens = new Map<string, Account>();
  const resetTokens = new Map<string, Account>();
  const mailbox: MailedLink[] = [];
  const registrations: Record<string, unknown>[] = [];
  // What reached the server, as `METHOD /path` — the server's own record, so a test can say "no
  // link was spent just by opening the page" without spying on the client.
  const received: string[] = [];
  const jar: { session: string | null } = { session: null };
  let sequence = 0;
  let offline = false;

  const mail = (kind: MailedLink['kind'], account: Account) => {
    const token = `${kind}-token-${++sequence}`;
    (kind === 'confirm' ? confirmTokens : resetTokens).set(token, account);
    mailbox.push({ kind, email: account.email, token });
  };

  const sessionBody = (account: Account, sessionId: string) => ({
    principal: {
      userId: account.userId,
      sessionId,
      email: account.email,
      roles: ['user'],
    },
    csrfToken: `csrf-${sessionId}`,
    expiresAt: Date.now() + 3_600_000,
    // Far enough out that no refresh timer fires inside a test.
    refreshAfter: Date.now() + 3_000_000,
    providers,
  });

  async function fetch(
    input: RequestInfo | URL,
    init: RequestInit = {},
  ): Promise<Response> {
    if (offline) throw new TypeError('Failed to fetch');
    const url = new URL(String(input));
    if (url.origin !== BASE_URL)
      throw new TypeError(`unexpected origin ${url.origin}`);
    const include = init.credentials === 'include';
    if (native && include) {
      throw new TypeError('CORS: credentials are not allowed for this origin');
    }
    const cookie = include ? jar.session : null;
    const body =
      typeof init.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    const method = init.method ?? 'GET';
    received.push(`${method} ${url.pathname}`);

    const reply = (
      status: number,
      payload: unknown,
      setSession?: string | null,
    ): Response => {
      // The jar only takes a cookie a credentialed request received.
      if (setSession !== undefined && include) jar.session = setSession;
      return new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    };
    const fail = (status: number, code: string) =>
      reply(status, { error: code });
    const issueBearer = (account: Account, sessionId: string) => {
      const accessToken = `access-${++sequence}`;
      const refreshToken = `refresh-${++sequence}`;
      accessTokens.set(accessToken, sessionId);
      refreshTokens.set(refreshToken, { sessionId, spent: false });
      return reply(200, {
        accessToken,
        accessTokenExpiresAt: Date.now() + 3_600_000,
        refreshToken,
        refreshTokenExpiresAt: Date.now() + 86_400_000,
        principal: sessionBody(account, sessionId).principal,
      });
    };
    const revokeSession = (sessionId: string) => {
      sessions.delete(sessionId);
      for (const [token, owner] of accessTokens) {
        if (owner === sessionId) accessTokens.delete(token);
      }
      for (const [token, entry] of refreshTokens) {
        if (entry.sessionId === sessionId) refreshTokens.delete(token);
      }
    };
    const bearerSession = (): string | null => {
      const header = new Headers(init.headers).get('authorization');
      const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
      const sessionId = token === null ? undefined : accessTokens.get(token);
      return sessionId !== undefined && sessions.has(sessionId)
        ? sessionId
        : null;
    };
    const signIn = (account: Account) => {
      const sessionId = `session-${++sequence}`;
      sessions.set(sessionId, account);
      if (native) return issueBearer(account, sessionId);
      return reply(200, sessionBody(account, sessionId), sessionId);
    };
    const email = typeof body.email === 'string' ? body.email : '';
    const password = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';

    if (method === 'POST' && url.pathname.startsWith('/rpc/')) {
      // Any product procedure: answers only a live bearer or cookie session, as the RPC scope does.
      const live = native
        ? bearerSession() !== null
        : cookie !== null && sessions.has(cookie);
      return live
        ? reply(200, { json: { ok: true } })
        : fail(401, 'UNAUTHORIZED');
    }

    switch (`${method} ${url.pathname}`) {
      case 'GET /auth/session': {
        if (native) {
          const sessionId = bearerSession();
          if (sessionId === null) return fail(401, 'UNAUTHORIZED');
          // The bearer carrier is never handed a CSRF proof: it has no cookie to defend.
          const { csrfToken: _proof, ...payload } = sessionBody(
            sessions.get(sessionId)!,
            sessionId,
          );
          return reply(200, payload);
        }
        const account = cookie === null ? undefined : sessions.get(cookie);
        return account
          ? reply(200, sessionBody(account, cookie!))
          : fail(401, 'UNAUTHORIZED');
      }
      case 'POST /auth/sign-out': {
        const proof = new Headers(init.headers).get('x-crystal-csrf');
        if (cookie === null || proof !== `csrf-${cookie}`) {
          return fail(403, 'AUTH_REQUEST_FORBIDDEN');
        }
        sessions.delete(cookie);
        return reply(200, { ok: true }, null);
      }
      case 'POST /auth/native/refresh': {
        if (!native) return fail(403, 'AUTH_REQUEST_FORBIDDEN');
        const token = String(body.refreshToken ?? '');
        const entry = refreshTokens.get(token);
        if (!entry) return fail(401, 'UNAUTHORIZED');
        if (entry.spent) {
          const recovered = refreshResults.get(token);
          if (
            recovered &&
            body.attemptId === recovered.attemptId &&
            refreshTokens.get(recovered.replacement)?.spent === false &&
            sessions.has(entry.sessionId)
          )
            return recovered.response.clone();
          // Reuse of a spent token: the whole family is presumed stolen and revoked.
          revokeSession(entry.sessionId);
          return fail(401, 'UNAUTHORIZED');
        }
        entry.spent = true;
        const response = issueBearer(
          sessions.get(entry.sessionId)!,
          entry.sessionId,
        );
        if (typeof body.attemptId === 'string') {
          const pair = await response.clone().json();
          refreshResults.set(token, {
            attemptId: body.attemptId,
            replacement: pair.refreshToken,
            response: response.clone(),
          });
        }
        return response;
      }
      case 'POST /auth/native/exchange': {
        if (!native) return fail(403, 'AUTH_REQUEST_FORBIDDEN');
        const code = String(body.code ?? '');
        const entry = nativeCodes.get(code);
        // Spent on first presentation, right or wrong verifier, as the server does.
        nativeCodes.delete(code);
        if (
          !entry ||
          (await pkceChallenge(String(body.codeVerifier ?? ''))) !==
            entry.challenge
        ) {
          return fail(401, 'UNAUTHORIZED');
        }
        return signIn(entry.account);
      }
      case 'POST /auth/native/sign-out': {
        if (!native) return fail(403, 'AUTH_REQUEST_FORBIDDEN');
        const sessionId = bearerSession();
        if (sessionId === null) return fail(401, 'UNAUTHORIZED');
        revokeSession(sessionId);
        return new Response(null, { status: 204 });
      }
      case 'GET /auth/providers':
        return reply(200, { providers });
      case 'POST /auth/password/register': {
        registrations.push(body);
        // Stricter than the browser's own `type=email` check, as the server is: an address with
        // no dot in its domain gets past the form and is refused here.
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
          return fail(400, 'AUTH_EMAIL_INVALID');
        }
        // Same answer whether the address is new or taken.
        if (!accounts.has(email)) {
          const account: Account = {
            userId: `user-${++sequence}`,
            email,
            displayName: String(body.displayName ?? ''),
            password: null,
            verified: false,
          };
          accounts.set(email, account);
          mail('confirm', account);
        }
        return reply(200, { ok: true });
      }
      case 'POST /auth/password/confirm': {
        const token = String(body.token ?? '');
        const account = confirmTokens.get(token);
        if (!account) return fail(400, 'AUTH_EMAIL_LINK_INVALID');
        if (password('password').length < MIN_PASSWORD_LENGTH) {
          return fail(400, 'AUTH_PASSWORD_TOO_SHORT');
        }
        confirmTokens.delete(token);
        account.password = password('password');
        account.verified = true;
        return signIn(account);
      }
      case 'POST /auth/password/sign-in': {
        const account = accounts.get(email);
        if (!account || account.password !== password('password')) {
          return fail(401, 'AUTH_INVALID_CREDENTIALS');
        }
        if (!account.verified) return fail(403, 'AUTH_EMAIL_NOT_VERIFIED');
        return signIn(account);
      }
      case 'POST /auth/password/forgot': {
        const account = accounts.get(email);
        if (account?.verified) mail('reset', account);
        return reply(200, { ok: true });
      }
      case 'POST /auth/password/reset': {
        const token = String(body.token ?? '');
        const account = resetTokens.get(token);
        if (!account) return fail(400, 'AUTH_EMAIL_LINK_INVALID');
        if (password('newPassword').length < MIN_PASSWORD_LENGTH) {
          return fail(400, 'AUTH_PASSWORD_TOO_SHORT');
        }
        resetTokens.delete(token);
        account.password = password('newPassword');
        return reply(200, { ok: true });
      }
      case 'POST /auth/password/resend-verification': {
        const account = accounts.get(email);
        if (account && !account.verified) mail('confirm', account);
        return reply(200, { ok: true });
      }
      default:
        return fail(404, 'NOT_FOUND');
    }
  }

  return {
    fetch,
    jar,
    mailbox,
    registrations,
    received,
    /** A verified account with a password, as if it had confirmed long ago. */
    addAccount(email: string, password: string, verified = true) {
      accounts.set(email, {
        userId: `user-${++sequence}`,
        email,
        displayName: email,
        password,
        verified,
      });
    },
    passwordOf: (email: string) => accounts.get(email)?.password ?? null,
    isSignedIn: () => jar.session !== null && sessions.has(jar.session),
    /**
     * What the system browser and the provider do between the app opening a native start URL and
     * the deep link coming back: the account signs in at the provider, and the server mints a
     * one-time code bound to the URL's PKCE challenge. Throws on a start URL the server would
     * refuse, so a test cannot pass on a malformed one.
     */
    completeProviderSignIn(startUrl: string, email: string): string {
      const url = new URL(startUrl);
      const challenge = url.searchParams.get('code_challenge') ?? '';
      if (
        url.origin !== BASE_URL ||
        !/^\/auth\/oidc\/[^/]+\/start$/.test(url.pathname) ||
        url.searchParams.get('client') !== 'native' ||
        !/^[A-Za-z0-9_-]{43}$/.test(challenge)
      ) {
        throw new Error(`the server would refuse ${startUrl}`);
      }
      const account = accounts.get(email);
      if (!account) throw new Error(`no account ${email}`);
      const code = `native-code-${++sequence}`;
      nativeCodes.set(code, { account, challenge });
      return code;
    },
    /** Every access token stops verifying, as after a sleep past its expiry; refresh tokens live on. */
    expireAccessTokens() {
      accessTokens.clear();
    },
    /** Live server-side sessions of any carrier — what a sign-out has to leave empty. */
    liveSessionCount: () => sessions.size,
    goOffline() {
      offline = true;
    },
  };
}

export type FakeAuthServer = ReturnType<typeof createFakeAuthServer>;
