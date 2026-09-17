import { describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedRpcLink,
  RpcAuthenticationUnavailableError,
} from '@/shared/api/rpcLink';

describe('authenticated product RPC link', () => {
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
      session: { getCsrfToken: async () => proof, invalidate },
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
      session: { getCsrfToken: () => ready, invalidate: vi.fn() },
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
      getCsrfToken: vi
        .fn()
        .mockResolvedValueOnce('csrf-session-1')
        .mockResolvedValueOnce('csrf-session-2'),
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
        async getCsrfToken() {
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
        getCsrfToken: async () => 'csrf-session-1',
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
