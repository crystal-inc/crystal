import { afterEach, expect, it, vi } from 'vitest';
import { startHostSession } from '@/features/mcp-host/application/startHostSession';
import { signedInProductAuth } from '../auth/_testProductRuntime';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('rediscovers a moved native relay on retry and does not send its old host token', async () => {
  vi.useFakeTimers();
  const first = 'http://127.0.0.1:23589';
  const second = 'http://127.0.0.1:23590';
  const sent: Array<{
    origin: string;
    path: string;
    authorization: string | null;
  }> = [];
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      sent.push({
        origin: url.origin,
        path: url.pathname,
        authorization: request.headers.get('authorization'),
      });
      if (url.pathname === '/rpc/mcp/host-grants')
        return Response.json({
          token: 'g'.repeat(43),
          expiresAt: Date.now() + 120_000,
        });
      if (url.pathname === '/host/challenge')
        return Response.json({
          relayId: 'afab083b-a486-4691-b78a-91f145248f00',
          relayOrigin: url.origin,
        });
      if (url.pathname === '/host/register')
        return Response.json({
          hostToken: url.origin === first ? 'old-host' : 'new-host',
          expiresAt: Date.now() + 120_000,
        });
      if (url.pathname === '/host/poll') throw new TypeError('Relay stopped');
      return new Response(null, { status: 204 });
    },
  );
  let resolutions = 0;
  const options = {
    relayOrigin: first,
    resolveRelayOrigin: async () => (++resolutions === 1 ? first : second),
    apiOrigin: 'https://api.crystal.test',
    session: signedInProductAuth().session,
    execution: { execute: async () => ({ content: [] }) },
  };
  const close = startHostSession(options);
  try {
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(250);
    const newRequests = sent.filter((request) => request.origin === second);
    expect(newRequests.map((request) => request.path)).toEqual([
      '/host/challenge',
      '/host/register',
      '/host/poll',
    ]);
    expect(newRequests[0]?.authorization).toBeNull();
    expect(newRequests[1]?.authorization).toBeNull();
    expect(newRequests[2]?.authorization).toBe('Bearer new-host');
  } finally {
    close();
  }
});
