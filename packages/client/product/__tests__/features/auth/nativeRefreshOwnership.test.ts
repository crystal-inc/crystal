import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { BASE_URL, createFakeAuthServer } from './_fakeAuthServer';
import { createMemorySessionCarrier } from './_memorySessionCarrier';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it.each(['same owner', 'new owner'] as const)(
  'drains a spent bearer refresh before reopening with %s',
  async (owner) => {
    const server = createFakeAuthServer({ origin: 'native' });
    server.addAccount('fixture@example.com', 'fixture password for tests');
    const kept = createMemorySessionCarrier();
    let release!: () => void;
    const responseHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const spent = new Promise<void>((resolve) => {
      started = resolve;
    });
    let holdFirst = true;
    let hostRefresh: Promise<unknown> = Promise.resolve();
    const nativeCarrier = {
      ...kept.carrier,
      refreshAccessToken() {
        const next = hostRefresh.then(async () => {
          const token = await kept.carrier.loadRefreshToken();
          if (token === null) return null;
          const response = await server.fetch(
            `${BASE_URL}/auth/native/refresh`,
            {
              method: 'POST',
              credentials: 'omit',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ refreshToken: token }),
            },
          );
          if (holdFirst) {
            holdFirst = false;
            started();
            await responseHeld;
          }
          if (response.status === 401) {
            await kept.carrier.clearRefreshToken();
            return null;
          }
          const issued: { accessToken: string; refreshToken: string } =
            await response.json();
          await kept.carrier.saveRefreshToken(issued.refreshToken);
          return issued.accessToken;
        });
        hostRefresh = next.catch(() => undefined);
        return next;
      },
    };
    const launch = () =>
      createBrowserAuthSession({
        baseUrl: BASE_URL,
        sessionCarrier: () =>
          owner === 'same owner' ? kept.carrier : nativeCarrier,
        fetch: async (input, init) => {
          const response = await server.fetch(input, init);
          if (String(input).endsWith('/auth/native/refresh') && holdFirst) {
            holdFirst = false;
            started();
            await responseHeld;
          }
          return response;
        },
      });
    const session = launch();
    const api = createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier: () => kept.carrier,
    });
    const issued = await api.signIn({
      email: 'fixture@example.com',
      password: 'fixture password for tests',
    });
    if (!issued.ok) throw new Error(issued.code);
    await session.establish(issued.issued);
    const rotating = session.refresh();
    await spent;
    session.invalidate();
    const next = owner === 'same owner' ? session : launch();
    const reopening = next.bootstrap();
    await vi.advanceTimersByTimeAsync(0);
    const exchangesBeforeReply = server.received.filter(
      (request) => request === 'POST /auth/native/refresh',
    ).length;
    release();
    await Promise.all([rotating, reopening]);

    expect(exchangesBeforeReply).toBe(1);
    expect(next.getSnapshot().status).toBe('authenticated');
    expect(server.liveSessionCount()).toBe(1);
    session.invalidate();
    next.invalidate();
  },
);
