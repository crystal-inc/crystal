import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthenticatedRpcLink } from '@/shared/api/rpcLink';
import { RequestAuthenticationUnavailableError } from '@/features/auth/authorizedFetch';
import {
  createBrowserAuthSession,
  type RequestAuthorization,
  type RpcSessionAuthority,
} from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { readKeptRefresh } from '@/features/auth/refreshRecovery';
import {
  BASE_URL,
  createFakeAuthServer,
} from '../../features/auth/_fakeAuthServer';
import { createMemorySessionCarrier } from '../../features/auth/_memorySessionCarrier';

const cookie = (proof: string): RequestAuthorization => ({
  credential: proof,
  credentials: 'include',
  headers: { 'x-crystal-csrf': proof },
});

/**
 * A stub session with the cookie carrier's recovery rule: a request that lost a race with
 * rotation is retried with the current credential, and a rejection of the current one ends the
 * session. The bearer rule is exercised against the real session below.
 */
function withCookieRecovery(
  stub: Pick<RpcSessionAuthority, 'getRequestAuthorization' | 'invalidate'>,
): RpcSessionAuthority {
  return {
    ...stub,
    async reauthorize(rejected) {
      const current = await stub.getRequestAuthorization().catch(() => null);
      if (current !== null && current.credential !== rejected.credential) {
        return current;
      }
      stub.invalidate();
      return null;
    },
  };
}

describe('authenticated product RPC link', () => {
  it('carries a bearer session as an Authorization header, with no cookie and no CSRF proof', async () => {
    const transportFailure = new Error('stop after request capture');
    const fetch = vi.fn(async (_request: Request) => {
      throw transportFailure;
    });
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery({
        getRequestAuthorization: async () => ({
          credential: 'access-1',
          credentials: 'omit',
          headers: { authorization: 'Bearer access-1' },
        }),
        invalidate: vi.fn(),
      }),
      fetch,
    });

    await expect(
      link.call(['agent', 'listSessions'], { runId: 'run-1' }, { context: {} }),
    ).rejects.toBe(transportFailure);

    const sent = fetch.mock.calls[0]![0];
    expect(sent.credentials).toBe('omit');
    expect(sent.headers.get('authorization')).toBe('Bearer access-1');
    expect(sent.headers.has('x-crystal-csrf')).toBe(false);
  });

  it('retries a bearer request rejected after rotation with the new access token', async () => {
    let token = 'access-old';
    const invalidate = vi.fn();
    const fetch = vi.fn(async (request: Request) => {
      if (request.headers.get('authorization') === 'Bearer access-old') {
        token = 'access-new';
        return new Response(null, { status: 401 });
      }
      throw new Error(`retried with ${request.headers.get('authorization')}`);
    });
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery({
        getRequestAuthorization: async () => ({
          credential: token,
          credentials: 'omit',
          headers: { authorization: `Bearer ${token}` },
        }),
        invalidate,
      }),
      fetch,
    });

    await expect(
      link.call(['agent', 'listSessions'], {}, { context: {} }),
    ).rejects.toThrow('retried with Bearer access-new');
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('retries an old request rejected after rotation without invalidating the new session', async () => {
    let proof = 'old';
    const invalidate = vi.fn();
    const bodies: string[] = [];
    const fetch = vi.fn(async (request: Request) => {
      bodies.push(await request.text());
      if (request.headers.get('x-crystal-csrf') === 'old') {
        proof = 'new';
        return new Response(null, { status: 401 });
      }
      throw new Error('retried');
    });
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery({
        getRequestAuthorization: async () => cookie(proof),
        invalidate,
      }),
      fetch,
    });
    await expect(
      link.call(
        ['agent', 'listSessions'],
        { runId: 'run-1' },
        { context: {} },
      ),
    ).rejects.toThrow('retried');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(bodies[0]).toBe(bodies[1]);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('holds dispatch until credential rotation publishes the fresh proof', async () => {
    let finish!: (proof: string) => void;
    const ready = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const fetch = vi.fn(async (_request: Request) => {
      throw new Error('captured');
    });
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery({
        getRequestAuthorization: () => ready.then(cookie),
        invalidate: vi.fn(),
      }),
      fetch,
    });
    const pending = link.call(['agent', 'listSessions'], {}, { context: {} });
    const rejected = expect(pending).rejects.toThrow('captured');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetch).not.toHaveBeenCalled();
    finish('rotated-proof');
    await rejected;
    expect(fetch.mock.calls[0]?.[0].headers.get('x-crystal-csrf')).toBe(
      'rotated-proof',
    );
  });

  it('sends cookies and the current in-memory CSRF proof through the RPC streaming fetch path', async () => {
    const transportFailure = new Error('stop after request capture');
    const fetch = vi.fn(async (_request: Request) => {
      throw transportFailure;
    });
    const session = {
      getRequestAuthorization: vi
        .fn()
        .mockResolvedValueOnce(cookie('csrf-session-1'))
        .mockResolvedValueOnce(cookie('csrf-session-2')),
      invalidate: vi.fn(),
    };
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery(session),
      fetch,
    });

    await expect(
      link.call(['agent', 'events'], { runId: 'run-1' }, { context: {} }),
    ).rejects.toBe(transportFailure);
    await expect(
      link.call(
        ['agent', 'listSessions'],
        { runId: 'run-1' },
        { context: {} },
      ),
    ).rejects.toBe(transportFailure);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]![0]).toMatchObject({
      credentials: 'include',
    });
    expect(fetch.mock.calls[0]![0].headers.get('x-crystal-csrf')).toBe(
      'csrf-session-1',
    );
    expect(fetch.mock.calls[1]![0].headers.get('x-crystal-csrf')).toBe(
      'csrf-session-2',
    );
  });

  it('fails closed before network access while auth readiness is absent', async () => {
    const fetch = vi.fn();
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery({
        async getRequestAuthorization() {
          throw new RequestAuthenticationUnavailableError();
        },
        invalidate: vi.fn(),
      }),
      fetch,
    });

    await expect(
      link.call(['agent', 'sendMessage'], {}, { context: {} }),
    ).rejects.toBeInstanceOf(RequestAuthenticationUnavailableError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('clears the live CSRF authority after an authenticated request receives 401', async () => {
    const invalidate = vi.fn();
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: withCookieRecovery({
        getRequestAuthorization: async () => cookie('csrf-session-1'),
        invalidate,
      }),
      fetch: vi.fn(async () => new Response(null, { status: 401 })),
    });

    await expect(
      link.call(['agent', 'listSessions'], {}, { context: {} }),
    ).rejects.toBeDefined();
    expect(invalidate).toHaveBeenCalledOnce();
  });
});

describe('a bearer session behind the RPC link', () => {
  const PASSWORD = 'correct horse battery';
  const sessions: { invalidate(): void }[] = [];
  afterEach(() => {
    // Drops each session's pending refresh timer.
    for (const session of sessions.splice(0)) session.invalidate();
  });

  /** A signed-in packaged app whose access token has just expired — the laptop slept. */
  async function wokenFromSleep() {
    const server = createFakeAuthServer({ origin: 'native' });
    server.addAccount('ada@example.com', PASSWORD);
    const keychain = createMemorySessionCarrier();
    let refreshReachable = true;
    const fetch: typeof server.fetch = (input, init) =>
      !refreshReachable && String(input).endsWith('/auth/native/refresh')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : server.fetch(input, init);
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      fetch,
      sessionCarrier: () => keychain.carrier,
    });
    sessions.push(session);
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch,
      sessionCarrier: () => keychain.carrier,
    });
    await session.bootstrap();
    const signedIn = await api.signIn({ email: 'ada@example.com', password: PASSWORD });
    if (!signedIn.ok) throw new Error(signedIn.code);
    await session.establish(signedIn.issued);
    server.expireAccessTokens();
    const link = createAuthenticatedRpcLink({
      url: `${BASE_URL}/rpc`,
      session,
      fetch: async (request: Request) =>
        fetch(request.url, {
          method: request.method,
          headers: request.headers,
          credentials: request.credentials,
          body: await request.text(),
        }),
    });
    const call = () => link.call(['agent', 'listSessions'], {}, { context: {} });
    const refreshes = () =>
      server.received.filter((entry) => entry === 'POST /auth/native/refresh').length;
    return {
      server,
      keychain,
      session,
      call,
      refreshes,
      takeRefreshOffline: () => {
        refreshReachable = false;
      },
    };
  }

  it('refreshes once for every request the expiry rejected, then retries each of them', async () => {
    const { session, call, refreshes, server } = await wokenFromSleep();

    await expect(Promise.all([call(), call()])).resolves.toEqual([
      { ok: true },
      { ok: true },
    ]);

    // A second refresh would have presented the token the first one spent, and the server would
    // have revoked the whole session as a replay.
    expect(refreshes()).toBe(1);
    expect(session.getSnapshot().status).toBe('authenticated');
    expect(server.liveSessionCount()).toBe(1);
  });

  it('signs out and forgets the kept token when the server refuses it', async () => {
    const { session, keychain, call } = await wokenFromSleep();
    await keychain.carrier.saveRefreshToken('refresh-revoked-elsewhere');

    await expect(call()).rejects.toBeDefined();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(keychain.stored()).toBeNull();
  });

  it('fails the RPC while offline and retains the signed-in session and pending refresh', async () => {
    const { session, keychain, call, server, takeRefreshOffline } =
      await wokenFromSleep();
    const signedIn = session.getSnapshot();
    expect(signedIn.status).toBe('authenticated');
    const kept = keychain.stored();
    if (kept === null) throw new Error('The signed-in session has no refresh token');
    const received = server.received.length;
    takeRefreshOffline();

    await expect(call()).rejects.toThrow('AUTH_REFRESH_TEMPORARILY_UNAVAILABLE');

    expect(server.received.slice(received)).toEqual([
      'POST /rpc/agent/listSessions',
    ]);
    expect(session.getSnapshot()).toEqual(signedIn);
    const pending = keychain.stored();
    if (pending === null) throw new Error('The failed refresh was discarded');
    expect(readKeptRefresh(pending)).toEqual({
      token: kept,
      attemptId: expect.any(String),
    });
    await expect(session.getRequestAuthorization()).rejects.toThrow(
      'AUTH_REFRESH_TEMPORARILY_UNAVAILABLE',
    );
  });
});
