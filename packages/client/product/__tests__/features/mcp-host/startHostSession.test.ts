import type {
  LocalMcpHostScope,
  McpHostBinding,
} from '@repo/api-contracts/mcp-host/authority';
import { afterEach, expect, it, vi } from 'vitest';
import { startHostSession } from '@/features/mcp-host/application/startHostSession';
import { installClientHost, type ClientHost } from '@/platform';
import { AGENT_WORK_LINGER_MS } from '@/shared/agent-work/agentWork';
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
    authorization: {
      kind: 'hosted' as const,
      apiOrigin: 'https://api.crystal.test',
    },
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

it('authorizes local registration and renewal natively without hosted grants', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);
  const session = signedInProductAuth().session;
  const scope = {
    userId: 'test-user',
    sessionId: 'test-session',
    libraryId: 'library',
  };
  const authorize = vi.fn(
    async (
      binding: McpHostBinding,
      scope: LocalMcpHostScope,
      expiresAt: number,
    ) => ({
      kind: 'local' as const,
      claims: { binding, scope, expiresAt },
      proof: 'p'.repeat(43),
    }),
  );
  const bodies: unknown[] = [];
  let resumePoll: ((response: Response) => void) | undefined;
  const network = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe('http://127.0.0.1:23589');
      if (url.pathname === '/host/challenge')
        return Response.json({
          relayId: 'afab083b-a486-4691-b78a-91f145248f00',
          relayOrigin: url.origin,
        });
      if (url.pathname === '/host/register' || url.pathname === '/host/renew') {
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({
          hostToken: 'host',
          expiresAt: Date.now() + 120_000,
        });
      }
      if (url.pathname === '/host/poll')
        return new Promise<Response>((resolve, reject) => {
          resumePoll = resolve;
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('closed')),
          );
        });
      return new Response(null, { status: 204 });
    },
  );
  vi.stubGlobal('fetch', network);
  const close = startHostSession({
    relayOrigin: 'http://127.0.0.1:23589',
    authorization: { kind: 'local', scope, authorize },
    session,
    execution: { execute: async () => ({ content: [] }) },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).toHaveBeenCalledWith(
    expect.objectContaining({ relayOrigin: 'http://127.0.0.1:23589' }),
    scope,
    220_000,
  );
  expect(bodies[0]).toMatchObject({
    authorization: { kind: 'local', claims: { scope, expiresAt: 220_000 } },
  });
  expect(bodies[0]).not.toHaveProperty('grant');
  await vi.advanceTimersByTimeAsync(80_000);
  resumePoll?.(new Response(null, { status: 204 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(bodies[1]).toMatchObject({
    authorization: { kind: 'local', claims: { expiresAt: 300_000 } },
  });
  expect(bodies[1]).not.toHaveProperty('hostId');
  close();
});

it('rejects expired local authentication before requesting a native proof', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(2_000_000);
  const authorize = vi.fn();
  const network = vi.fn(async () =>
    Response.json({
      relayId: 'afab083b-a486-4691-b78a-91f145248f00',
      relayOrigin: 'http://127.0.0.1:23589',
    }),
  );
  vi.stubGlobal('fetch', network);
  const close = startHostSession({
    relayOrigin: 'http://127.0.0.1:23589',
    session: signedInProductAuth().session,
    authorization: {
      kind: 'local',
      scope: {
        userId: 'test-user',
        sessionId: 'test-session',
        libraryId: 'library',
      },
      authorize,
    },
    execution: { execute: async () => ({ content: [] }) },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(authorize).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  close();
});

it('counts an agent as working for its call, not for its connection', async () => {
  vi.useFakeTimers();
  const release = vi.fn();
  const holdBackgroundWork = vi.fn(() => release);
  const uninstall = installClientHost({
    holdBackgroundWork,
  } as Partial<ClientHost> as ClientHost);
  const calls: { callId: string; forMs: number }[] = [];
  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(new Request(input, init).url);
      if (url.pathname === '/rpc/mcp/host-grants')
        return Response.json({
          token: 'g'.repeat(43),
          expiresAt: Date.now() + 3_600_000,
        });
      if (url.pathname === '/host/challenge')
        return Response.json({
          relayId: 'afab083b-a486-4691-b78a-91f145248f00',
          relayOrigin: url.origin,
        });
      if (url.pathname === '/host/register')
        return Response.json({
          hostToken: 'host',
          expiresAt: Date.now() + 3_600_000,
        });
      if (url.pathname === '/host/poll') {
        const call = calls.shift();
        if (call)
          return Response.json({
            kind: 'call',
            callId: call.callId,
            connectionId: 'connection',
            name: 'look',
            input: {},
            deadline: Date.now() + call.forMs,
          });
        await new Promise((resolve) => setTimeout(resolve, 25_000));
      }
      return new Response(null, { status: 204 });
    },
  );
  let answer: (() => void) | undefined;
  const execute = vi.fn(
    () =>
      new Promise<{ content: [] }>((resolve) => {
        answer = () => resolve({ content: [] });
      }),
  );
  const close = startHostSession({
    relayOrigin: 'http://127.0.0.1:23589',
    authorization: { kind: 'hosted', apiOrigin: 'https://api.crystal.test' },
    session: signedInProductAuth().session,
    execution: { execute },
  });
  try {
    await vi.advanceTimersByTimeAsync(20_000);
    expect(holdBackgroundWork).not.toHaveBeenCalled();
    calls.push({ callId: 'answered', forMs: 600_000 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(execute).toHaveBeenCalledOnce();
    expect(holdBackgroundWork).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(AGENT_WORK_LINGER_MS + 60_000);
    expect(release).not.toHaveBeenCalled();
    answer?.();
    await vi.advanceTimersByTimeAsync(AGENT_WORK_LINGER_MS);
    expect(release).toHaveBeenCalledOnce();

    // A call that ignores its deadline does not keep the app awake.
    calls.push({ callId: 'stuck', forMs: 60_000 });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(holdBackgroundWork).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000 + AGENT_WORK_LINGER_MS);
    expect(release).toHaveBeenCalledTimes(2);
  } finally {
    close();
    uninstall();
  }
});
