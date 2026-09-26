import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { RouterProvider } from '@/navigation/RouterProvider';
import type {
  BrowserAuthSession,
  BrowserAuthSnapshot,
} from '@/features/auth/authSession';

const authorization = Object.freeze({
  credential: 'csrf-proof',
  credentials: 'include' as const,
  headers: Object.freeze({ 'x-crystal-csrf': 'csrf-proof' }),
});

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
    establish: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    getRequestAuthorization: async () => authorization,
    requireRequestAuthorization: () => authorization,
    reauthorize: async () => null,
    requireRealtimeProtocols: async () => [
      'crystal-workspace-v2',
      'csrf-proof',
    ],
    reauthorizeRealtimeProtocols: async () => null,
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

function renderBoundary(session: BrowserAuthSession) {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RouterProvider>
      <QueryClientProvider client={queryClient}>
        <AuthServicesProvider session={session}>{children}</AuthServicesProvider>
      </QueryClientProvider>
    </RouterProvider>
  );
  return render(
    <AuthBoundary>
      <div>authenticated product</div>
    </AuthBoundary>,
    { wrapper },
  );
}

afterEach(cleanup);

describe('AuthBoundary', () => {
  it('bootstraps once and withholds product children until the session is authenticated', async () => {
    const auth = createSession({ status: 'bootstrapping' });
    renderBoundary(auth.session);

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

  it('offers an explicit retry when session bootstrap fails', () => {
    const auth = createSession({
      status: 'failed',
      error: 'AUTH_SESSION_HTTP_503',
    });
    renderBoundary(auth.session);

    screen.getByRole('button', { name: 'Try again' }).click();
    expect(auth.session.bootstrap).toHaveBeenCalledTimes(2);
  });
});
