import type { BrowserAuthProvider } from '@/features/auth/authSession';

/**
 * An in-memory stand-in for the server's password and session routes, mocked at the one real I/O
 * boundary the auth feature has: `fetch`.
 *
 * It models the BROWSER's cookie jar as well as the server, because that is where
 * `credentials: 'include'` actually matters: a cross-origin request made without it neither
 * stores the session cookie a response sets nor sends the one the jar holds. Tests can then
 * assert on the resulting state (is there a session?) instead of on how `fetch` was called.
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
  options: Readonly<{ providers?: readonly BrowserAuthProvider[] }> = {},
) {
  const providers = options.providers ?? [];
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
    if (url.origin !== BASE_URL) throw new TypeError(`unexpected origin ${url.origin}`);
    const include = init.credentials === 'include';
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
    const signIn = (account: Account) => {
      const sessionId = `session-${++sequence}`;
      sessions.set(sessionId, account);
      return reply(200, sessionBody(account, sessionId), sessionId);
    };
    const email = typeof body.email === 'string' ? body.email : '';
    const password = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';

    switch (`${method} ${url.pathname}`) {
      case 'GET /auth/session': {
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
    goOffline() {
      offline = true;
    },
  };
}

export type FakeAuthServer = ReturnType<typeof createFakeAuthServer>;
