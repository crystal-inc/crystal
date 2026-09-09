import { describe, expect, it, vi } from 'vitest';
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

    expect(session.requireRealtimeProtocols()).toEqual([
      'crystal-workspace-v1',
      'csrf-secret',
    ]);
    session.invalidate();

    expect(session.getSnapshot()).toEqual({ status: 'unauthenticated' });
    expect(() => session.requireCsrfToken()).toThrow(
      AuthSessionUnavailableError,
    );
    expect(() => session.requireRealtimeProtocols()).toThrow(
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
