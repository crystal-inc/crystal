import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { renderAuthHooks } from './_renderAuthHook';
import { createFakeAuthServer } from '../../_fakeAuthServer';

afterEach(cleanup);

describe('useSession', () => {
  it('reads loading until the session has been asked', () => {
    const { hook } = renderAuthHooks();

    expect(hook.result.current.session).toEqual({ status: 'loading' });
  });

  it('reads anonymous when the server knows no session', async () => {
    const { hook, session } = renderAuthHooks();

    await act(() => session.bootstrap());

    expect(hook.result.current.session).toEqual({ status: 'anonymous' });
  });

  it('reads the signed-in account when the server has a session', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@example.com', 'correct horse battery');
    const { hook, session } = renderAuthHooks(server);

    await act(() =>
      hook.result.current.actions.signIn({
        email: 'ada@example.com',
        password: 'correct horse battery',
      }),
    );

    expect(session.getSnapshot().status).toBe('authenticated');
    expect(hook.result.current.session).toMatchObject({
      status: 'authenticated',
      principal: { email: 'ada@example.com' },
    });
  });

  it('reads unavailable — not anonymous — when the session could not be asked', async () => {
    const server = createFakeAuthServer();
    const { hook, session } = renderAuthHooks(
      server,
      async () => new Response('unavailable', { status: 503 }),
    );

    await act(() => session.bootstrap());

    expect(hook.result.current.session).toEqual({
      status: 'unavailable',
      error: 'AUTH_REFRESH_TEMPORARILY_UNAVAILABLE',
    });
  });

  it('refuses to guess a session when no composition supplied one', () => {
    expect(() => renderHook(() => useSession())).toThrow(
      /AuthServicesProvider/,
    );
  });
});
