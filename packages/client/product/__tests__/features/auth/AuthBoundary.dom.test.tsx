import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import type {
  BrowserAuthSession,
  BrowserAuthSnapshot,
} from '@/features/auth/authSession';

function createSession(initial: BrowserAuthSnapshot) {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const session: BrowserAuthSession = {
    getSnapshot: () => snapshot,
    getProviders: () => [],
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    bootstrap: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    getCsrfToken: async () => 'test-csrf-proof',
    requireCsrfToken: () => 'csrf-proof',
    requireRealtimeProtocols: async () => [
      'crystal-workspace-v2',
      'csrf-proof',
    ],
    invalidate: vi.fn(),
  };
  return {
    session,
    publish(next: BrowserAuthSnapshot) {
      snapshot = next;
      for (const listener of listeners) listener();
    },
  };
}

afterEach(cleanup);

describe('AuthBoundary', () => {
  it('bootstraps once and withholds product children until the session is authenticated', async () => {
    const auth = createSession({ status: 'bootstrapping' });
    render(
      <AuthBoundary session={auth.session}>
        <div>authenticated product</div>
      </AuthBoundary>,
    );

    expect(screen.getByRole('status').textContent).toContain(
      'Restoring your session',
    );
    expect(screen.queryByText('authenticated product')).toBeNull();
    expect(auth.session.bootstrap).toHaveBeenCalledOnce();

    await act(async () =>
      auth.publish({
        status: 'authenticated',
        expiresAt: 1_800_000,
        refreshAfter: 1_350_000,
        providers: [],
        principal: {
          userId: 'user-1',
          sessionId: 'session-1',
          email: 'user@crystal.test',
          roles: ['user'],
        },
      }),
    );

    expect(screen.getByText('authenticated product')).toBeDefined();
  });

  it('renders the production sign-in surface when the cookie session is absent', () => {
    const auth = createSession({ status: 'unauthenticated' });
    render(
      <AuthBoundary
        session={auth.session}
        signInHref='https://api.crystal.test/auth/oidc/company/start'
      >
        <div>authenticated product</div>
      </AuthBoundary>,
    );

    expect(
      screen.getByRole('heading', { name: 'Sign in to Crystal' }),
    ).toBeDefined();
    expect(
      screen
        .getByRole('link', { name: 'Continue to sign in' })
        .getAttribute('href'),
    ).toBe('https://api.crystal.test/auth/oidc/company/start');
    expect(screen.queryByText('authenticated product')).toBeNull();
  });

  it('offers an explicit retry when session bootstrap fails', () => {
    const auth = createSession({
      status: 'failed',
      error: 'AUTH_SESSION_HTTP_503',
    });
    render(
      <AuthBoundary session={auth.session}>
        <div>authenticated product</div>
      </AuthBoundary>,
    );

    screen.getByRole('button', { name: 'Try again' }).click();
    expect(auth.session.bootstrap).toHaveBeenCalledTimes(2);
  });
});
