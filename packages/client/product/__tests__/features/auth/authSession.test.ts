import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import {
  AuthSessionUnavailableError,
  createBrowserAuthSession,
} from '@/features/auth/authSession';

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
    const proof = session.getCsrfToken().then(proofReady);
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
      'crystal-workspace-v2',
      'rotated',
    ]);
    await signingOut;
    expect(fetch.mock.calls[3]?.[1]?.headers).toEqual({
      'x-crystal-csrf': 'rotated',
    });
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
    expect(session.requireCsrfToken()).toBe('rotated');
    expect(statuses).toEqual(['authenticated']);
    expect(vi.getTimerCount()).toBe(1);
    session.invalidate();
    expect(vi.getTimerCount()).toBe(0);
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
    expect(fetch).toHaveBeenCalledTimes(2);
    session.invalidate();
    finish(new Response(null, { status: 204 }));
    await Promise.all(pending);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().status).toBe('unauthenticated');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('revokes authority when a scheduled refresh fails', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(sessionResponse('initial'))
      .mockRejectedValueOnce(new TypeError('Network unavailable'));
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    await session.bootstrap();
    await vi.advanceTimersByTimeAsync(1_350_000);
    expect(session.getSnapshot().status).toBe('unauthenticated');
    expect(() => session.requireCsrfToken()).toThrow(
      AuthSessionUnavailableError,
    );
    expect(vi.getTimerCount()).toBe(0);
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
    expect(session.requireCsrfToken()).toBe('csrf-secret');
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
    expect(() => session.requireCsrfToken()).toThrow(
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
    expect(session.requireCsrfToken()).toBe('csrf-after-refresh');
  });

  it('revokes in-memory request and realtime authority immediately', async () => {
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch: vi.fn(async () => sessionResponse('csrf-secret')),
    });
    await session.bootstrap();

    expect(await session.requireRealtimeProtocols()).toEqual([
      'crystal-workspace-v2',
      'csrf-secret',
    ]);
    session.invalidate();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(() => session.requireCsrfToken()).toThrow(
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
          expect(() => session.requireCsrfToken()).toThrow(
            AuthSessionUnavailableError,
          );
        },
      ),
    );
  });
});
