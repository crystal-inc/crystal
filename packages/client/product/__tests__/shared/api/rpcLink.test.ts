import { describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedRpcLink,
  RpcAuthenticationUnavailableError,
} from '@/shared/api/rpcLink';

describe('authenticated product RPC link', () => {
  it('sends cookies and the current in-memory CSRF proof through the RPC streaming fetch path', async () => {
    const transportFailure = new Error('stop after request capture');
    const fetch = vi.fn(async (_request: Request) => {
      throw transportFailure;
    });
    const session = {
      requireCsrfToken: vi
        .fn()
        .mockReturnValueOnce('csrf-session-1')
        .mockReturnValueOnce('csrf-session-2'),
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
      link.call(['frontierRun', 'snapshot'], { runId: 'run-1' }, { context: {} }),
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
        requireCsrfToken() {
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
        requireCsrfToken: () => 'csrf-session-1',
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
