import { describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedRpcLink,
  RpcAuthenticationUnavailableError,
} from '@/shared/api/rpcLink';
import type { RequestAuthorization } from '@/features/auth/authSession';

const cookie = (proof: string): RequestAuthorization => ({
  credential: proof,
  credentials: 'include',
  headers: { 'x-crystal-csrf': proof },
});

describe('authenticated product RPC link', () => {
  it('carries a bearer session as an Authorization header, with no cookie and no CSRF proof', async () => {
    const transportFailure = new Error('stop after request capture');
    const fetch = vi.fn(async (_request: Request) => {
      throw transportFailure;
    });
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: {
        getRequestAuthorization: async () => ({
          credential: 'access-1',
          credentials: 'omit',
          headers: { authorization: 'Bearer access-1' },
        }),
        invalidate: vi.fn(),
      },
      fetch,
    });

    await expect(
      link.call(['frontierRun', 'snapshot'], { runId: 'run-1' }, { context: {} }),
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
      session: {
        getRequestAuthorization: async () => ({
          credential: token,
          credentials: 'omit',
          headers: { authorization: `Bearer ${token}` },
        }),
        invalidate,
      },
      fetch,
    });

    await expect(
      link.call(['frontierRun', 'snapshot'], {}, { context: {} }),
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
      session: { getRequestAuthorization: async () => cookie(proof), invalidate },
      fetch,
    });
    await expect(
      link.call(
        ['frontierRun', 'snapshot'],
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
      session: { getRequestAuthorization: () => ready.then(cookie), invalidate: vi.fn() },
      fetch,
    });
    const pending = link.call(['frontierRun', 'snapshot'], {}, { context: {} });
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
      session,
      fetch,
    });

    await expect(
      link.call(['frontierRun', 'events'], { runId: 'run-1' }, { context: {} }),
    ).rejects.toBe(transportFailure);
    await expect(
      link.call(
        ['frontierRun', 'snapshot'],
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
      session: {
        async getRequestAuthorization() {
          throw new RpcAuthenticationUnavailableError();
        },
        invalidate: vi.fn(),
      },
      fetch,
    });

    await expect(
      link.call(['frontierRun', 'start'], {}, { context: {} }),
    ).rejects.toBeInstanceOf(RpcAuthenticationUnavailableError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('clears the live CSRF authority after an authenticated request receives 401', async () => {
    const invalidate = vi.fn();
    const link = createAuthenticatedRpcLink({
      url: 'https://api.crystal.test/rpc',
      session: {
        getRequestAuthorization: async () => cookie('csrf-session-1'),
        invalidate,
      },
      fetch: vi.fn(async () => new Response(null, { status: 401 })),
    });

    await expect(
      link.call(['frontierRun', 'snapshot'], {}, { context: {} }),
    ).rejects.toBeDefined();
    expect(invalidate).toHaveBeenCalledOnce();
  });
});
