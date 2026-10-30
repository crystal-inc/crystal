import { afterEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createNativeHost } from '../../src/host/createNativeHost';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
});

it('restores through the fixed host command and receives access material only', async () => {
  vi.mocked(invoke).mockResolvedValue('fixture-access');
  const host = createNativeHost({ documentLocation: { protocol: 'tauri:' } });
  const fetch = vi.fn(async () =>
    Response.json({
      principal: {
        userId: 'fixture-user',
        sessionId: 'fixture-session',
        email: 'fixture@example.com',
        roles: ['user'],
      },
      expiresAt: Date.now() + 3_600_000,
      refreshAfter: Date.now() + 3_000_000,
      providers: [],
    }),
  );
  const session = createBrowserAuthSession({
    baseUrl: 'https://api.fixture.test',
    fetch,
    sessionCarrier: () => host.sessionCarrier,
  });
  await session.bootstrap();
  expect(session.getSnapshot().status).toBe('authenticated');
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ['plugin:crystal-credentials|refresh_access_token'],
  ]);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    'https://api.fixture.test/auth/session',
    {
      credentials: 'omit',
      headers: { authorization: 'Bearer fixture-access' },
    },
  );
  session.invalidate();
});

it('does not read stored refresh material when the host reports no session', async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const host = createNativeHost({ documentLocation: { protocol: 'tauri:' } });
  const fetch = vi.fn();
  const session = createBrowserAuthSession({
    baseUrl: 'https://api.fixture.test',
    fetch,
    sessionCarrier: () => host.sessionCarrier,
  });
  await session.bootstrap();
  expect(session.getSnapshot().status).toBe('unauthenticated');
  expect(fetch).not.toHaveBeenCalled();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ['plugin:crystal-credentials|refresh_access_token'],
  ]);
});
