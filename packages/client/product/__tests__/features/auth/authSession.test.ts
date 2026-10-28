import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import {
  AuthSessionUnavailableError,
  createBrowserAuthSession,
} from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { BASE_URL, createFakeAuthServer } from './_fakeAuthServer';
import { createMemorySessionCarrier } from './_memorySessionCarrier';

const principal = {
  userId: 'user-1',
  sessionId: 'session-1',
  email: 'user@crystal.test',
  roles: ['user'] as const,
};

const providers = [
  {
    provider: 'integration-oidc',
    displayName: 'Integration OIDC',
    startUrl: '/auth/oidc/integration-oidc/start',
  },
] as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

function sessionResponse(
  csrfToken: string,
  overrides: Partial<{
    expiresAt: number;
    refreshAfter: number;
    providers: unknown;
  }> = {},
): Response {
  return Response.json({
    principal,
    csrfToken,
    expiresAt: 1_800_000,
    refreshAfter: 1_350_000,
    providers,
    ...overrides,
  });
}

describe('browser auth session', () => {
  it('waits for the new CSRF proof before RPC, realtime and sign-out during rotation', async () => {
    let finishSession!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishSession = resolve;
          }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    const refreshing = session.refresh();
    await vi.advanceTimersByTimeAsync(0);
    const proofReady = vi.fn();
    const proof = session
      .getRequestAuthorization()
      .then((authorization) => proofReady(authorization.credential));
    const protocols = session.requireRealtimeProtocols();
    const signingOut = session.signOut();
    await vi.advanceTimersByTimeAsync(0);
    expect(proofReady).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(3);
    finishSession(sessionResponse('rotated'));
    await refreshing;
    await proof;
    expect(proofReady).toHaveBeenCalledWith('rotated');
    await expect(protocols).resolves.toEqual([
      'crystal-workspace-v3',
      'rotated',
    ]);
    await signingOut;
    expect(fetch.mock.calls[3]?.[1]?.headers).toEqual({
      'x-crystal-csrf': 'rotated',
    });
  });

  it('drains a pre-departure rotation before obtaining a genuinely new session proof', async () => {
    let finishOld!: (response: Response) => void;
    let finishFresh!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finishFresh = resolve;
          }),
      );
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    const oldRotation = session.refresh();
    await vi.advanceTimersByTimeAsync(0);
    const drained = session.getRequestAuthorization();
    const freshProof = drained.then(() => session.refresh());
    const resumed = vi.fn();
    void freshProof.then(resumed);
    expect(fetch).toHaveBeenCalledTimes(3);
    finishOld(sessionResponse('pre-departure'));
    await oldRotation;
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(resumed).not.toHaveBeenCalled();
    expect(fetch.mock.calls[3]?.[1]?.headers).toMatchObject({
      'x-crystal-csrf': 'pre-departure',
    });
    finishFresh(
      Response.json({
        principal: { ...principal, userId: 'user-2', sessionId: 'session-2' },
        csrfToken: 'fresh-return',
        expiresAt: 1_800_000,
        refreshAfter: 1_350_000,
        providers,
      }),
    );
    await freshProof;
    expect(session.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { userId: 'user-2', sessionId: 'session-2' },
    });
    expect(session.requireRequestAuthorization().credential).toBe(
      'fresh-return',
    );
    expect(resumed).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[2]?.[1]).toMatchObject({ credentials: 'include' });
    expect(fetch.mock.calls[4]?.[1]).toMatchObject({ credentials: 'include' });
    session.invalidate();
  });

  it('refreshes at the server deadline without unmounting the authenticated editor', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        sessionResponse('rotated', {
          expiresAt: 3_150_000,
          refreshAfter: 2_700_000,
        }),
      );
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    const statuses: string[] = [];
    session.subscribe(() => statuses.push(session.getSnapshot().status));
    await vi.advanceTimersByTimeAsync(1_349_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(session.requireRequestAuthorization().credential).toBe('rotated');
    expect(statuses).toEqual(['authenticated']);
    expect(vi.getTimerCount()).toBe(1);
    session.invalidate();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes once before concurrent requests when a suspended timer missed its deadline', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        sessionResponse('rotated', {
          expiresAt: 3_150_000,
          refreshAfter: 2_700_000,
        }),
      );
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    // Time passed while callbacks were suspended. Do not execute the queued timer.
    vi.setSystemTime(1_350_001);
    const [proofs, protocols] = await Promise.all([
      Promise.all(
        Array.from({ length: 20 }, () => session.getRequestAuthorization()),
      ),
      session.requireRealtimeProtocols(),
    ]);
    expect(proofs.every((proof) => proof.credential === 'rotated')).toBe(true);
    expect(protocols[1]).toBe('rotated');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(session.getSnapshot().status).toBe('authenticated');
    expect(vi.getTimerCount()).toBe(1);
    session.invalidate();
  });

  it('rotates the kept replacement after recovering an already-expired browser access credential', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        sessionResponse('expired-result', {
          expiresAt: 1_340_000,
          refreshAfter: 1_340_000,
        }),
      )
      .mockResolvedValueOnce(
        sessionResponse('fresh', {
          expiresAt: 3_150_000,
          refreshAfter: 2_700_000,
        }),
      );
    const session = createBrowserAuthSession({ baseUrl: BASE_URL, fetch });
    await session.bootstrap();
    vi.setSystemTime(1_350_001);
    await session.refresh();
    expect(session.requireRequestAuthorization().credential).toBe('fresh');
    expect(fetch).toHaveBeenCalledTimes(4);
    session.invalidate();
  });

  it('coalesces refreshes and does not restore authority after invalidation during refresh', async () => {
    let finish!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    const pending = [session.refresh(), session.refresh()];
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    session.invalidate();
    finish(new Response(null, { status: 204 }));
    await Promise.all(pending);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().status).toBe('unauthenticated');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the product authenticated during a transient refresh failure and recovers on its retry timer', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        sessionResponse('rotated', { refreshAfter: 2_700_000 }),
      );
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    await vi.advanceTimersByTimeAsync(1_350_000);
    expect(session.getSnapshot().status).toBe('authenticated');
    await expect(session.getRequestAuthorization()).rejects.toThrow();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.getSnapshot().status).toBe('authenticated');
    expect(session.requireRequestAuthorization().credential).toBe('rotated');
    session.invalidate();
  });

  it('bootstraps the cookie session once and keeps the CSRF proof outside the public snapshot', async () => {
    const fetch = vi.fn(async () => sessionResponse('csrf-secret'));
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });

    await Promise.all([session.bootstrap(), session.bootstrap()]);

    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      'https://api.crystal.test/auth/session',
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(session.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal,
    });
    expect(JSON.stringify(session.getSnapshot())).not.toContain('csrf-secret');
    expect(session.requireRequestAuthorization().credential).toBe(
      'csrf-secret',
    );
  });

  it('publishes the server-owned expiry, refresh schedule and provider list', async () => {
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch: vi.fn(async () => sessionResponse('csrf-secret')),
    });

    await session.bootstrap();

    expect(session.getSnapshot()).toEqual({
      status: 'authenticated',
      principal,
      expiresAt: 1_800_000,
      refreshAfter: 1_350_000,
      providers,
    });
  });

  it('surfaces the configured providers to an unauthenticated surface without inventing one', async () => {
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), {
            status: 401,
          }),
      ),
    });

    await session.bootstrap();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(session.getProviders()).toEqual([]);
  });

  it('fails closed and publishes an unauthenticated snapshot when no live session exists', async () => {
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch: vi.fn(async () => new Response(null, { status: 401 })),
    });

    await session.bootstrap();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(() => session.requireRequestAuthorization().credential).toThrow(
      AuthSessionUnavailableError,
    );
  });

  it('rotates the in-memory proof through the credentialed refresh seam', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('csrf-before-refresh'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(sessionResponse('csrf-after-refresh'));
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();

    await session.refresh();

    const refreshRequest = fetch.mock.calls[1]!;
    expect(refreshRequest[0]).toBe(
      'https://api.crystal.test/auth/session/refresh',
    );
    expect(refreshRequest[1]).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: { 'x-crystal-csrf': 'csrf-before-refresh' },
    });
    expect(session.requireRequestAuthorization().credential).toBe(
      'csrf-after-refresh',
    );
  });

  it('revokes in-memory request and realtime authority immediately', async () => {
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch: vi.fn(async () => sessionResponse('csrf-secret')),
    });
    await session.bootstrap();

    expect(await session.requireRealtimeProtocols()).toEqual([
      'crystal-workspace-v3',
      'csrf-secret',
    ]);
    session.invalidate();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(() => session.requireRequestAuthorization().credential).toThrow(
      AuthSessionUnavailableError,
    );
    await expect(session.requireRealtimeProtocols()).rejects.toThrow(
      AuthSessionUnavailableError,
    );
  });

  it('never grants authority to session payloads outside the exact response shape', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ maxLength: 40 }),
        fc.jsonValue(),
        fc.boolean(),
        async (suffix, value, nested) => {
          const unknownKey = `unexpected_${suffix}`;
          const complete = {
            principal,
            csrfToken: 'csrf-secret',
            expiresAt: 1_800_000,
            refreshAfter: 1_350_000,
            providers,
          };
          const payload = nested
            ? {
                ...complete,
                principal: { ...principal, [unknownKey]: value },
              }
            : { ...complete, [unknownKey]: value };
          const session = createBrowserAuthSession({
            baseUrl: 'https://api.crystal.test',
            fetch: async () => Response.json(payload),
          });

          await session.bootstrap();

          expect(session.getSnapshot().status).toBe('failed');
          expect(
            () => session.requireRequestAuthorization().credential,
          ).toThrow(AuthSessionUnavailableError);
        },
      ),
    );
  });
});

describe('bearer auth session', () => {
  const PASSWORD = 'correct horse battery';

  /** A native-origin server, one confirmed account, and a Keychain that starts as given. */
  function nativeHost(initial: string | null = null) {
    const server = createFakeAuthServer({ origin: 'native' });
    server.addAccount('ada@example.com', PASSWORD);
    const keychain = createMemorySessionCarrier(initial);
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier: () => keychain.carrier,
    });
    // A fresh session over the SAME carrier is what an app restart is.
    const launch = () =>
      createBrowserAuthSession({
        baseUrl: BASE_URL,
        fetch: server.fetch,
        sessionCarrier: () => keychain.carrier,
      });
    return { server, keychain, api, launch };
  }

  async function signedIn() {
    const host = nativeHost();
    const session = host.launch();
    await session.bootstrap();
    const result = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!result.ok) throw new Error(result.code);
    await session.establish(result.issued);
    return { ...host, session };
  }

  it('keeps a shared native credential valid when two session owners bootstrap concurrently', async () => {
    const host = await signedIn();
    host.session.invalidate();
    let requests: Promise<unknown> = Promise.resolve();
    const attempts: string[] = [];
    // The real server serializes rotations on its session row. Model the same
    // transaction boundary while both client owners reach host storage together.
    const fetch: typeof globalThis.fetch = (url, init) => {
      if (!String(url).endsWith('/auth/native/refresh'))
        return host.server.fetch(url, init);
      attempts.push(JSON.parse(String(init?.body)).attemptId);
      const result = requests.then(() => host.server.fetch(url, init));
      requests = result.catch(() => undefined);
      return result;
    };
    const launch = () =>
      createBrowserAuthSession({
        baseUrl: BASE_URL,
        fetch,
        sessionCarrier: () => host.keychain.carrier,
      });
    const a = launch(),
      b = launch();
    try {
      await Promise.all([a.bootstrap(), b.bootstrap()]);
      expect(a.getSnapshot().status).toBe('authenticated');
      expect(b.getSnapshot().status).toBe('authenticated');
      expect(attempts).toHaveLength(2);
      expect(new Set(attempts).size).toBe(2);
      expect(host.keychain.stored()).toMatch(/^refresh-/);
    } finally {
      a.invalidate();
      b.invalidate();
    }
  });

  it('signs in with the tokens from the body: access in memory, refresh in the host keychain', async () => {
    const { session, keychain } = await signedIn();

    expect(session.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { email: 'ada@example.com' },
      // The server's numbers, read back through `GET /auth/session` — never computed here.
      expiresAt: 3_600_000,
      refreshAfter: 3_000_000,
    });
    const authorization = session.requireRequestAuthorization();
    expect(authorization).toEqual({
      credential: expect.stringMatching(/^access-/),
      credentials: 'omit',
      headers: { authorization: `Bearer ${authorization.credential}` },
    });
    expect(keychain.stored()).toMatch(/^refresh-/);
    expect(JSON.stringify(session.getSnapshot())).not.toMatch(
      /access-|refresh-/,
    );
  });

  it.each([3_000_001, 3_600_001])(
    'refreshes a native credential before I/O after the timer was suspended until %i',
    async (now) => {
      const { session, server, keychain } = await signedIn();
      const previous = session.requireRequestAuthorization().credential;
      const refreshToken = keychain.stored();
      vi.setSystemTime(now);
      const proofs = await Promise.all(
        Array.from({ length: 20 }, () => session.getRequestAuthorization()),
      );
      expect(
        proofs.every(
          (proof) =>
            proof.credential !== previous &&
            proof.credential === proofs[0]!.credential,
        ),
      ).toBe(true);
      expect(keychain.stored()).not.toBe(refreshToken);
      expect(
        server.received.filter(
          (request) => request === 'POST /auth/native/refresh',
        ),
      ).toHaveLength(1);
      expect(session.getSnapshot().status).toBe('authenticated');
      session.invalidate();
    },
  );

  it.each([
    ['before', 0],
    ['after', 0],
    ['after', 4_000_000],
  ] as const)(
    'recovers a native refresh lost %s server consumption, including restart at %i',
    async (where, resumedAt) => {
      const host = nativeHost();
      let dropped = false;
      const session = createBrowserAuthSession({
        baseUrl: BASE_URL,
        sessionCarrier: () => host.keychain.carrier,
        fetch: async (input, init) => {
          if (dropped && String(input).endsWith('/auth/native/refresh')) {
            dropped = false;
            if (where === 'after') await host.server.fetch(input, init);
            throw new TypeError('Synthetic lost response');
          }
          return host.server.fetch(input, init);
        },
      });
      const result = await host.api.signIn({
        email: 'ada@example.com',
        password: PASSWORD,
      });
      if (!result.ok) throw new Error(result.code);
      await session.establish(result.issued);
      const original = host.keychain.stored();
      dropped = true;
      await expect(session.refresh()).rejects.toThrow();
      expect(session.getSnapshot().status).toBe('authenticated');
      await expect(session.requireRealtimeProtocols()).rejects.toThrow();
      expect(host.keychain.stored()).not.toBe(original);
      // The pending operation is kept atomically with the old token, so a fresh
      // process can recover it without replaying a different operation.
      session.invalidate();
      vi.setSystemTime(resumedAt);
      const restarted = host.launch();
      await restarted.bootstrap();
      expect(restarted.getSnapshot().status).toBe('authenticated');
      expect(restarted.requireRequestAuthorization().credential).toMatch(
        /^access-/,
      );
      expect(host.keychain.stored()).toMatch(/^refresh-/);
      const requests = host.server.received.filter(
        (request) => request === 'POST /auth/native/refresh',
      );
      expect(requests).toHaveLength(
        (where === 'after' ? 2 : 1) + (resumedAt ? 1 : 0),
      );
      restarted.invalidate();
    },
  );

  it('bounds transient retry traffic and cancels retry ownership on sign-out', async () => {
    const host = nativeHost();
    const session = host.launch();
    const result = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!result.ok) throw new Error(result.code);
    await session.establish(result.issued);
    host.server.goOffline();
    await expect(session.refresh()).rejects.toThrow();
    const calls = host.server.received.length;
    await Promise.allSettled(
      Array.from({ length: 20 }, () => session.getRequestAuthorization()),
    );
    expect(host.server.received).toHaveLength(calls);
    expect(vi.getTimerCount()).toBe(1);
    await session.signOut();
    expect(host.keychain.stored()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(session.getSnapshot().status).toBe('unauthenticated');
  });

  it('reports a network reauthorization failure as unavailable rather than a revoked session', async () => {
    const { session, server } = await signedIn();
    const rejected = await session.requireRealtimeProtocols();
    server.goOffline();
    await expect(
      session.reauthorizeRealtimeProtocols(rejected),
    ).rejects.toThrow('AUTH_REFRESH_TEMPORARILY_UNAVAILABLE');
    expect(session.getSnapshot().status).toBe('authenticated');
    await expect(
      session.reauthorizeRealtimeProtocols(rejected),
    ).rejects.toThrow('AUTH_REFRESH_TEMPORARILY_UNAVAILABLE');
    session.invalidate();
  });

  it('resumes after a restart from the kept refresh token and keeps the rotated one', async () => {
    const { keychain, launch } = await signedIn();
    const beforeRestart = keychain.stored();

    const restarted = launch();
    await restarted.bootstrap();

    expect(restarted.getSnapshot().status).toBe('authenticated');
    expect(keychain.stored()).not.toBe(beforeRestart);

    // A second restart presents the token the first one was handed. Had that rotation not been
    // kept, this would replay a spent token, the server would revoke the family, and the user
    // would find themselves signed out after relaunching the app.
    const again = launch();
    await again.bootstrap();
    expect(again.getSnapshot().status).toBe('authenticated');
  });

  it('is signed out without a kept token, and asks the server nothing', async () => {
    const { server, launch } = nativeHost();

    const session = launch();
    await session.bootstrap();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(server.received).toEqual([]);
  });

  it('forgets a kept token the server refuses', async () => {
    const { keychain, launch } = nativeHost('refresh-unknown');

    const session = launch();
    await session.bootstrap();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(keychain.stored()).toBeNull();
  });

  it('rotates at the server deadline and keeps the new refresh token', async () => {
    const { session, keychain, launch } = await signedIn();
    const before = session.requireRequestAuthorization().credential;
    const keptBefore = keychain.stored();

    await vi.advanceTimersByTimeAsync(3_000_000);

    expect(session.getSnapshot().status).toBe('authenticated');
    expect(session.requireRequestAuthorization().credential).not.toBe(before);
    expect(keychain.stored()).not.toBe(keptBefore);
    const restarted = launch();
    await restarted.bootstrap();
    expect(restarted.getSnapshot().status).toBe('authenticated');
  });

  it('opens realtime with the bearer subprotocol pair', async () => {
    const { session } = await signedIn();

    await expect(session.requireRealtimeProtocols()).resolves.toEqual([
      'crystal-workspace-bearer-v3',
      session.requireRequestAuthorization().credential,
    ]);
  });

  it('signs out at the server and clears the kept token', async () => {
    const { session, keychain, server } = await signedIn();

    await session.signOut();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(keychain.stored()).toBeNull();
    expect(server.liveSessionCount()).toBe(0);
    expect(server.received.at(-1)).toBe('POST /auth/native/sign-out');
  });
  it('never refreshes a newer account while recovering an expired replacement', async () => {
    const host = nativeHost();
    host.server.addAccount('bea@example.com', PASSWORD);
    let recoveredToken: string | null = null;
    let pauseNextLoad = false;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const carrier = {
      ...host.keychain.carrier,
      async compareExchangeRefreshToken(
        expected: string | null,
        replacement: string | null,
      ) {
        const changed = await host.keychain.carrier.compareExchangeRefreshToken(
          expected,
          replacement,
        );
        if (changed && replacement === recoveredToken) pauseNextLoad = true;
        return changed;
      },
      async loadRefreshToken() {
        if (pauseNextLoad) {
          pauseNextLoad = false;
          ready();
          await held;
        }
        return host.keychain.carrier.loadRefreshToken();
      },
    };
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      sessionCarrier: () => carrier,
      fetch: async (input, init) => {
        const response = await host.server.fetch(input, init);
        if (String(input).endsWith('/auth/native/refresh')) {
          const issued: unknown = await response.clone().json();
          if (
            typeof issued !== 'object' ||
            issued === null ||
            !('refreshToken' in issued) ||
            typeof issued.refreshToken !== 'string'
          )
            throw new Error('Issued refresh token required');
          recoveredToken = issued.refreshToken;
          // The recovered response's access credential expired while the app was absent.
          vi.setSystemTime(4_000_000);
        }
        return response;
      },
    });
    const a = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!a.ok) throw new Error(a.code);
    await session.establish(a.issued);
    const recovering = session.refresh();
    await started;
    const b = await host.api.signIn({
      email: 'bea@example.com',
      password: PASSWORD,
    });
    if (!b.ok) throw new Error(b.code);
    await session.establish(b.issued);
    const newerFamily = host.keychain.stored();
    const snapshot = session.getSnapshot();
    release();
    await recovering;
    expect(session.getSnapshot()).toBe(snapshot);
    expect(snapshot).toMatchObject({
      status: 'authenticated',
      principal: { email: 'bea@example.com' },
    });
    expect(host.keychain.stored()).toBe(newerFamily);
    expect(
      host.server.received.filter(
        (request) => request === 'POST /auth/native/refresh',
      ),
    ).toHaveLength(1);
    const restarted = host.launch();
    await restarted.bootstrap();
    expect(restarted.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { email: 'bea@example.com' },
    });
    session.invalidate();
    restarted.invalidate();
  });

  it('final review: a superseded bearer bootstrap cannot overwrite the newer established family', async () => {
    const host = nativeHost();
    host.server.addAccount('bea@example.com', PASSWORD);
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let ready!: () => void;
    const started = new Promise<void>((r) => {
      ready = r;
    });
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      sessionCarrier: () => host.keychain.carrier,
      fetch: async (input, init) => {
        const response = await host.server.fetch(input, init);
        if (String(input).endsWith('/auth/native/refresh')) {
          ready();
          await held;
        }
        return response;
      },
    });
    const first = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!first.ok) throw new Error(first.code);
    await session.establish(first.issued);
    session.invalidate();
    const old = session.bootstrap();
    await started;
    const next = await host.api.signIn({
      email: 'bea@example.com',
      password: PASSWORD,
    });
    if (!next.ok) throw new Error(next.code);
    await session.establish(next.issued);
    const snapshot = session.getSnapshot(),
      family = host.keychain.stored();
    expect(snapshot).toMatchObject({
      status: 'authenticated',
      principal: { email: 'bea@example.com' },
    });
    release();
    await old;
    expect(session.getSnapshot()).toBe(snapshot);
    expect(host.keychain.stored()).toBe(family);
    session.invalidate();
  });
  it('final review: a rotated original bearer token remains restartable after ordinary invalidate', async () => {
    const host = nativeHost();
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let ready!: () => void;
    const started = new Promise<void>((r) => {
      ready = r;
    });
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      sessionCarrier: () => host.keychain.carrier,
      fetch: async (input, init) => {
        const response = await host.server.fetch(input, init);
        if (String(input).endsWith('/auth/native/refresh')) {
          ready();
          await held;
        }
        return response;
      },
    });
    const result = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!result.ok) throw new Error(result.code);
    await session.establish(result.issued);
    const original = host.keychain.stored();
    const rotating = session.refresh();
    await started;
    session.invalidate();
    release();
    await rotating;
    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(host.keychain.stored()).not.toBe(original);
    expect(host.keychain.stored()).not.toBeNull();
    const restarted = host.launch();
    await restarted.bootstrap();
    expect(restarted.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { email: 'ada@example.com' },
    });
    restarted.invalidate();
  });

  it('final review: an opening superseded while queued behind a host save never persists its family', async () => {
    const host = nativeHost();
    host.server.addAccount('bea@example.com', PASSWORD);
    host.server.addAccount('cy@example.com', PASSWORD);
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let ready!: () => void;
    const started = new Promise<void>((r) => {
      ready = r;
    });
    let first = true;
    const carrier = {
      ...host.keychain.carrier,
      async saveRefreshToken(token: string) {
        if (first) {
          first = false;
          ready();
          await held;
        }
        await host.keychain.carrier.saveRefreshToken(token);
      },
    };
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      sessionCarrier: () => carrier,
      fetch: host.server.fetch,
    });
    const a = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!a.ok) throw new Error(a.code);
    const firstOpening = session.establish(a.issued);
    await started;
    const b = await host.api.signIn({
      email: 'bea@example.com',
      password: PASSWORD,
    });
    if (!b.ok) throw new Error(b.code);
    const middle = session.establish(b.issued);
    const c = await host.api.signIn({
      email: 'cy@example.com',
      password: PASSWORD,
    });
    if (!c.ok) throw new Error(c.code);
    const latest = session.establish(c.issued);
    if (
      typeof b.issued !== 'object' ||
      b.issued === null ||
      !('refreshToken' in b.issued) ||
      typeof b.issued.refreshToken !== 'string'
    )
      throw new Error('Real issued bearer family required');
    release();
    await Promise.all([firstOpening, middle, latest]);
    expect(host.keychain.saved).not.toContain(b.issued.refreshToken);
    expect(host.keychain.saved).toHaveLength(2);
    expect(session.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { email: 'cy@example.com' },
    });
    const restarted = host.launch();
    await restarted.bootstrap();
    expect(restarted.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { email: 'cy@example.com' },
    });
    session.invalidate();
    restarted.invalidate();
  });
  it('final review: a late refused bearer refresh cannot clear a newer established family', async () => {
    const host = nativeHost();
    host.server.addAccount('bea@example.com', PASSWORD);
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    let ready!: () => void;
    const started = new Promise<void>((r) => {
      ready = r;
    });
    const session = createBrowserAuthSession({
      baseUrl: BASE_URL,
      sessionCarrier: () => host.keychain.carrier,
      fetch: async (input, init) => {
        const response = await host.server.fetch(input, init);
        if (String(input).endsWith('/auth/native/refresh')) {
          expect(response.status).toBe(401);
          ready();
          await held;
        }
        return response;
      },
    });
    const a = await host.api.signIn({
      email: 'ada@example.com',
      password: PASSWORD,
    });
    if (!a.ok) throw new Error(a.code);
    await session.establish(a.issued);
    const token = host.keychain.stored();
    if (!token) throw new Error('Original bearer family required');
    // The real fixture server spends this token; retaining it now exercises actual reuse refusal.
    expect(
      (
        await host.server.fetch(BASE_URL + '/auth/native/refresh', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ refreshToken: token }),
        })
      ).status,
    ).toBe(200);
    session.invalidate();
    const old = session.bootstrap();
    await started;
    const b = await host.api.signIn({
      email: 'bea@example.com',
      password: PASSWORD,
    });
    if (!b.ok) throw new Error(b.code);
    await session.establish(b.issued);
    const snapshot = session.getSnapshot(),
      family = host.keychain.stored();
    release();
    await old;
    expect(session.getSnapshot()).toBe(snapshot);
    expect(host.keychain.stored()).toBe(family);
    const restarted = host.launch();
    await restarted.bootstrap();
    expect(restarted.getSnapshot()).toMatchObject({
      status: 'authenticated',
      principal: { email: 'bea@example.com' },
    });
    session.invalidate();
    restarted.invalidate();
  });
});

it('releases a cancelled cookie read lock even if its response body never settles', async () => {
  let release!: (value: unknown) => void;
  const body = new Promise<unknown>((resolve) => {
    release = resolve;
  });
  const stalled = sessionResponse('retired');
  vi.spyOn(stalled, 'json').mockReturnValue(body);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(stalled)
    .mockResolvedValueOnce(sessionResponse('current'));
  const session = createBrowserAuthSession({ baseUrl: BASE_URL, fetch });
  const retired = session.bootstrap();
  await vi.advanceTimersByTimeAsync(0);
  expect(stalled.json).toHaveBeenCalledOnce();
  await session.establish(undefined);
  const snapshot = session.getSnapshot();
  expect(session.requireRequestAuthorization().credential).toBe('current');
  release({
    principal,
    csrfToken: 'retired',
    expiresAt: 1_800_000,
    refreshAfter: 1_350_000,
    providers,
  });
  await retired;
  expect(session.getSnapshot()).toBe(snapshot);
  expect(session.requireRequestAuthorization().credential).toBe('current');
  session.invalidate();
});

describe('passive provider cookie completion proof', () => {
  it('verifies a valid preexisting cookie without publishing, rotating credentials or changing timers', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('original'))
      .mockResolvedValueOnce(sessionResponse('different-proof'));
    const session = createBrowserAuthSession({ baseUrl: BASE_URL, fetch });
    await session.bootstrap();
    const snapshot = session.getSnapshot();
    const authorization = session.requireRequestAuthorization();
    const timers = vi.getTimerCount();
    const listener = vi.fn();
    session.subscribe(listener);
    const signal = new AbortController().signal;
    expect(await session.hasVerifiedCookieSession(signal)).toBe(true);
    expect(fetch.mock.calls[1]).toEqual([
      `${BASE_URL}/auth/session?refresh=false`,
      { credentials: 'include', signal },
    ]);
    expect(session.getSnapshot()).toBe(snapshot);
    expect(session.requireRequestAuthorization()).toBe(authorization);
    expect(listener).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(timers);
    session.invalidate();
  });
  it.each(['401', 'malformed', 'expired', 'infra'] as const)(
    'rejects %s without changing session state',
    async (ending) => {
      const response =
        ending === '401'
          ? new Response(null, { status: 401 })
          : ending === 'malformed'
            ? Response.json({ principal })
            : ending === 'expired'
              ? sessionResponse('proof', { expiresAt: 0 })
              : new Response(null, { status: 500 });
      const session = createBrowserAuthSession({
        baseUrl: BASE_URL,
        fetch: async () => response,
      });
      const snapshot = session.getSnapshot();
      const listener = vi.fn();
      session.subscribe(listener);
      expect(
        await session.hasVerifiedCookieSession(new AbortController().signal),
      ).toBe(false);
      expect(session.getSnapshot()).toBe(snapshot);
      expect(listener).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it.each(['abort', 'retirement'] as const)(
    'rejects a late cookie proof after %s',
    async (ending) => {
      let release!: (response: Response) => void;
      const fetch = vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      );
      const session = createBrowserAuthSession({ baseUrl: BASE_URL, fetch });
      const controller = new AbortController();
      const proof = session.hasVerifiedCookieSession(controller.signal);
      if (ending === 'abort') controller.abort();
      else session.invalidate();
      const snapshot = session.getSnapshot();
      release(sessionResponse('late'));
      expect(await proof).toBe(false);
      expect(session.getSnapshot()).toBe(snapshot);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it('never reads an already aborted attempt or a native carrier through browser cookies', async () => {
    const fetch = vi.fn();
    const cookie = createBrowserAuthSession({ baseUrl: BASE_URL, fetch });
    const controller = new AbortController();
    controller.abort();
    expect(await cookie.hasVerifiedCookieSession(controller.signal)).toBe(
      false,
    );
    const native = createBrowserAuthSession({
      baseUrl: BASE_URL,
      fetch,
      sessionCarrier: () => createMemorySessionCarrier().carrier,
    });
    expect(
      await native.hasVerifiedCookieSession(new AbortController().signal),
    ).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('native offline sign-out forgets the kept token without inventing a server proof', async () => {
  const { carrier } = createMemorySessionCarrier('kept-refresh-token');
  const fetch = vi.fn(async () => {
    throw new TypeError('Network unavailable');
  });
  const session = createBrowserAuthSession({
    baseUrl: BASE_URL,
    fetch,
    sessionCarrier: () => carrier,
  });
  await session.bootstrap();
  expect(session.getSnapshot().status).toBe('failed');
  await session.signOut();
  expect(session.getSnapshot().status).toBe('unauthenticated');
  expect(await carrier.loadRefreshToken()).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});
