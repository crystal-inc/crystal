import { expect, it, vi } from 'vitest';
import { createAuthorizedFetch } from '@/features/auth/authorizedFetch';

it.each([401, 403])(
  'keeps existing authentication recovery for image-search HTTP %s',
  async (status) => {
    const authorization = {
      credential: 'test-proof',
      credentials: 'omit' as const,
      headers: {},
    };
    const reauthorize = vi.fn(async () => ({
      ...authorization,
      credential: 'next-test-proof',
    }));
    const invalidate = vi.fn();
    const send = vi.fn(async () => new Response(null, { status: 200 }));
    send.mockResolvedValueOnce(new Response(null, { status }));
    const fetch = createAuthorizedFetch(
      {
        getRequestAuthorization: async () => authorization,
        reauthorize,
        invalidate,
      },
      { fetch: send },
    );
    const response = await fetch('https://api.test/rpc/imageSearch/search', {
      method: 'POST',
      body: '{}',
    });
    expect(response.status).toBe(status === 401 ? 200 : 403);
    expect(reauthorize).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
    expect(send).toHaveBeenCalledTimes(status === 401 ? 2 : 1);
    expect(invalidate).not.toHaveBeenCalled();
  },
);
