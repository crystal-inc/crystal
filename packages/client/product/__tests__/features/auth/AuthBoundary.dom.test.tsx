import { Blob as CloneableBlob } from 'node:buffer';
import { transferableAbortController } from 'node:util';
import { IDBFactory } from 'fake-indexeddb';
import {
  openHostedWorkspaceCatalog,
  WorkspaceCatalogProvider,
} from '@/features/workspace-catalog';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import { AuthBoundary } from '@/features/auth/AuthBoundary';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { RouterProvider } from '@/navigation/RouterProvider';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { BASE_URL, createFakeAuthServer } from './_fakeAuthServer';
import { createMemorySessionCarrier } from './_memorySessionCarrier';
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
    hasVerifiedCookieSession: async () => false,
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
        <AuthServicesProvider session={session}>
          {children}
        </AuthServicesProvider>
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AuthBoundary', () => {
  it('keeps the editor mounted when the native credential store briefly fails during scheduled refresh', async () => {
    vi.useFakeTimers();
    const email = 'session-test@crystal.test';
    const password = 'correct horse battery';
    const server = createFakeAuthServer({ origin: 'native' });
    server.addAccount(email, password);
    const { carrier } = createMemorySessionCarrier();
    const sessionCarrier = {
      ...carrier,
      loadRefreshToken: vi.fn(carrier.loadRefreshToken),
    };
    const options = {
      baseUrl: BASE_URL,
      fetch: server.fetch,
      sessionCarrier: () => sessionCarrier,
    };
    const session = createBrowserAuthSession(options);
    try {
      const result = await createPasswordAuthApi(options).signIn({
        email,
        password,
      });
      if (!result.ok) throw new Error(result.code);
      await session.establish(result.issued);
      const before = session.getSnapshot();
      if (before.status !== 'authenticated')
        throw new Error('Expected active session');
      const credential = session.requireRequestAuthorization().credential;
      const view = renderBoundary(session);
      const editor = screen.getByText('authenticated product');
      sessionCarrier.loadRefreshToken.mockRejectedValueOnce({
        code: 'credential-store-unavailable',
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(before.refreshAfter - Date.now());
      });
      expect(
        screen.queryByText('Crystal could not restore your session.'),
      ).toBeNull();
      expect(screen.getByText('authenticated product')).toBe(editor);
      await expect(session.getRequestAuthorization()).rejects.toThrow(
        'AUTH_REFRESH_TEMPORARILY_UNAVAILABLE',
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(screen.getByText('authenticated product')).toBe(editor);
      expect(session.requireRequestAuthorization().credential).not.toBe(
        credential,
      );
      view.unmount();
    } finally {
      session.invalidate();
      vi.useRealTimers();
    }
  });

  it('keeps the same editor mounted across a network refresh failure and an online recovery', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    const response = (proof: string) =>
      Response.json({
        principal: {
          userId: 'u',
          sessionId: 's',
          email: 'u@example.test',
          roles: ['user'],
        },
        csrfToken: proof,
        expiresAt: proof === 'recovered' ? 3_150_000 : 1_800_000,
        refreshAfter: proof === 'recovered' ? 2_700_000 : 1_350_000,
        providers: [],
      });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(response('initial'))
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValueOnce(response('recovered'));
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.crystal.test',
      fetch,
    });
    const view = renderBoundary(session);
    try {
      const editor = await screen.findByText('authenticated product');
      await act(async () => {
        await session.refresh().catch(() => undefined);
      });
      expect(screen.getByText('authenticated product')).toBe(editor);
      expect(
        screen.queryByText('Crystal could not restore your session.'),
      ).toBeNull();
      now.mockReturnValue(1_350_001);
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      expect(session.requireRequestAuthorization().credential).toBe(
        'recovered',
      );
      expect(screen.getByText('authenticated product')).toBe(editor);
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      view.unmount();
      session.invalidate();
    }
  });

  it.each(['online', 'visibilitychange'])(
    'catches up an overdue session on %s without remounting the product',
    async (event) => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(0);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      const response = (proof: string, refreshAfter: number) =>
        Response.json({
          principal: {
            userId: 'user-1',
            sessionId: 'session-1',
            email: 'user@crystal.test',
            roles: ['user'],
          },
          csrfToken: proof,
          expiresAt: 1_800_000,
          refreshAfter,
          providers: [],
        });
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(response('initial', 1_350_000))
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(response('rotated', 1_700_000));
      const session = createBrowserAuthSession({
        baseUrl: 'https://api.crystal.test',
        fetch,
      });
      const mounted = vi.fn();
      const unmounted = vi.fn();
      function Product() {
        useMountEffect(() => {
          mounted();
          return unmounted;
        });
        return <div>live product</div>;
      }
      const rendered = render(
        <RouterProvider>
          <AuthServicesProvider session={session}>
            <AuthBoundary>
              <Product />
            </AuthBoundary>
          </AuthServicesProvider>
        </RouterProvider>,
      );
      try {
        await screen.findByText('live product');
        now.mockReturnValue(1_350_001);
        await act(async () => {
          (event === 'online' ? window : document).dispatchEvent(
            new Event(event),
          );
        });
        expect(session.requireRequestAuthorization().credential).toBe(
          'rotated',
        );
        expect(fetch).toHaveBeenCalledTimes(3);
        expect(mounted).toHaveBeenCalledOnce();
        expect(unmounted).not.toHaveBeenCalled();
      } finally {
        rendered.unmount();
        session.invalidate();
      }
    },
  );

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

  it('keeps what was typed while the visitor moves between its screens, until a session opens', async () => {
    window.history.replaceState(null, '', '/auth/sign-in');
    const user = userEvent.setup();
    const { session, publish } = createSession({ status: 'unauthenticated' });
    renderBoundary(session);
    const value = (label: string) =>
      (screen.getByLabelText(label) as HTMLInputElement).value;
    try {
      await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
      await user.type(screen.getByLabelText('Password'), 'correct horse');
      await user.click(screen.getByRole('button', { name: 'Sign up' }));
      await screen.findByRole('button', { name: 'Create account' });
      expect(value('Email')).toBe('ada@crystal.test');
      await user.type(screen.getByLabelText('Full name'), 'Ada');

      await user.click(screen.getByRole('button', { name: 'Log in' }));
      await screen.findByLabelText('Password');
      expect(value('Email')).toBe('ada@crystal.test');
      expect(value('Password')).toBe('correct horse');

      // Only in memory: neither the address nor anything kept says it.
      expect(window.location.href).not.toContain('ada');
      expect(JSON.stringify(window.history.state)).not.toContain('correct');
      expect(JSON.stringify({ ...localStorage })).not.toContain('correct');
      expect(JSON.stringify({ ...sessionStorage })).not.toContain('correct');

      act(() =>
        publish({
          status: 'authenticated',
          expiresAt: 1_800_000,
          refreshAfter: 1_350_000,
          providers: [],
          principal: {
            userId: 'user-1',
            sessionId: 'session-1',
            email: 'ada@crystal.test',
            roles: ['user'],
          },
        }),
      );
      await screen.findByText('authenticated product');
      act(() => publish({ status: 'unauthenticated' }));
      await screen.findByLabelText('Password');
      expect(value('Email')).toBe('');
      expect(value('Password')).toBe('');
    } finally {
      window.history.replaceState(null, '', '/');
    }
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

  it('releases product providers when an authenticated account changes directly', async () => {
    const principal = (userId: string) => ({
      status: 'authenticated' as const,
      expiresAt: 1_800_000,
      refreshAfter: 1_350_000,
      providers: [],
      principal: {
        userId,
        sessionId: `session-${userId}`,
        email: `${userId}@crystal.test`,
        roles: ['user' as const],
      },
    });
    const auth = createSession(principal('first'));
    const mounted = vi.fn();
    const released = vi.fn();
    function AccountProvider() {
      useMountEffect(() => {
        mounted();
        return released;
      });
      return <div>account product</div>;
    }
    const queryClient = new QueryClient();
    render(
      <RouterProvider>
        <QueryClientProvider client={queryClient}>
          <AuthServicesProvider session={auth.session}>
            <AuthBoundary>
              <AccountProvider />
            </AuthBoundary>
          </AuthServicesProvider>
        </QueryClientProvider>
      </RouterProvider>,
    );
    expect(mounted).toHaveBeenCalledTimes(1);
    await act(async () => auth.publish(principal('second')));
    expect(released).toHaveBeenCalledTimes(1);
    expect(mounted).toHaveBeenCalledTimes(2);
  });
  it('releases same-user providers for a new session and preserves them during same-session refresh', async () => {
    const signedIn = (sessionId: string): BrowserAuthSnapshot => ({
      status: 'authenticated',
      expiresAt: 10000,
      refreshAfter: 9000,
      providers: [],
      principal: {
        userId: 'same',
        sessionId,
        email: 'same@example.test',
        roles: ['user'],
      },
    });
    const auth = createSession(signedIn('first'));
    const mounted = vi.fn();
    const released = vi.fn();
    function Provider() {
      useMountEffect(() => {
        mounted();
        return released;
      });
      return <p>ready</p>;
    }
    const queryClient = new QueryClient();
    render(
      <RouterProvider>
        <QueryClientProvider client={queryClient}>
          <AuthServicesProvider session={auth.session}>
            <AuthBoundary>
              <Provider />
            </AuthBoundary>
          </AuthServicesProvider>
        </QueryClientProvider>
      </RouterProvider>,
    );
    await act(async () => auth.publish(signedIn('first')));
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(released).not.toHaveBeenCalled();
    await act(async () => auth.publish(signedIn('second')));
    expect(mounted).toHaveBeenCalledTimes(2);
    expect(released).toHaveBeenCalledTimes(1);
    queryClient.clear();
  });
});

function signedIn(
  userId = 'account-a',
  sessionId = 'session-a',
): BrowserAuthSnapshot {
  return {
    status: 'authenticated',
    expiresAt: Date.now() + 3600_000,
    refreshAfter: Date.now() + 3500_000,
    providers: [],
    principal: {
      userId,
      sessionId,
      email: `${userId}@example.test`,
      roles: ['user'],
    },
  };
}
function deferredProof() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function transition(name: 'pagehide' | 'pageshow', persisted = true) {
  window.dispatchEvent(new window.PageTransitionEvent(name, { persisted }));
}
function renderStreamBoundary(auth: ReturnType<typeof createSession>) {
  vi.stubGlobal('Blob', CloneableBlob);
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  const streams: Request[] = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function PrivateSurface() {
    const current = auth.session.getSnapshot();
    return (
      <p>
        {current.status === 'authenticated'
          ? `private ${current.principal.userId}:${current.principal.sessionId}`
          : 'unverified'}
      </p>
    );
  }
  const view = render(
    <RouterProvider>
      <QueryClientProvider client={client}>
        <AuthServicesProvider session={auth.session}>
          <AuthBoundary>
            <WorkspaceCatalogProvider
              service={{
                createWorkspaceCatalog: async (signal) =>
                  (
                    await openHostedWorkspaceCatalog({
                      baseUrl: 'https://api.test',
                      session: auth.session,
                      signal,
                      fetch: async (req) => {
                        const current = auth.session.getSnapshot();
                        if (
                          new URL(req.url).pathname ===
                            '/rpc/catalog/bootstrap' &&
                          current.status === 'authenticated'
                        )
                          return Response.json({
                            userId: current.principal.userId,
                            selectedTeamId: null,
                            capabilities: { catalog: 2, teamsEnabled: true },
                          });
                        if (
                          new URL(req.url).pathname === '/rpc/catalog/events'
                        ) {
                          streams.push(req);
                          return new Promise<Response>((_resolve, reject) => {
                            if (req.signal.aborted)
                              reject(new DOMException('Aborted', 'AbortError'));
                            else
                              req.signal.addEventListener(
                                'abort',
                                () =>
                                  reject(
                                    new DOMException('Aborted', 'AbortError'),
                                  ),
                                { once: true },
                              );
                          });
                        }
                        throw new Error('Unexpected BFCache fixture request');
                      },
                    })
                  ).catalog,
                queryOptions: {
                  retry: false,
                  staleTime: Infinity,
                  networkMode: 'always',
                  refetchOnWindowFocus: false,
                },
                mutationOptions: { retry: false, networkMode: 'always' },
              }}
            >
              <PrivateSurface />
            </WorkspaceCatalogProvider>
          </AuthBoundary>
        </AuthServicesProvider>
      </QueryClientProvider>
    </RouterProvider>,
  );
  return { view, streams, client };
}

it('persisted departure aborts actual owned catalog streams synchronously and current session proof remounts without rewriting pending bytes', async () => {
  const auth = createSession(signedIn());
  const proof = deferredProof();
  auth.session.refresh = vi.fn(async () => proof.promise);
  const f = renderStreamBoundary(auth);
  await waitFor(() => expect(f.streams).toHaveLength(1));
  const outbox = new DocumentSyncOutbox({
    indexedDB: new IDBFactory(),
    name: `bfcache-${crypto.randomUUID()}`,
  });
  await outbox.freezeUpdate({
    accountId: 'account-a',
    workspaceId: 'file',
    generation: 1,
    updateId: 'original-id',
    bytes: new Uint8Array([7, 8, 9]),
    origin: {
      endpoint: 'https://api.test',
      sessionId: 'session-a',
      linkId: 'original-link',
    },
  });
  const before = await outbox.list('account-a');
  act(() => {
    transition('pagehide');
    expect(f.streams[0]!.signal.aborted).toBe(true);
  });
  expect(screen.queryByText('private account-a:session-a')).toBeNull();
  act(() => transition('pageshow'));
  await waitFor(() => expect(auth.session.refresh).toHaveBeenCalledOnce());
  expect(screen.queryByText('private account-a:session-a')).toBeNull();
  await act(async () => {
    auth.publish(signedIn('account-b', 'session-b'));
    proof.resolve();
  });
  await waitFor(() => expect(f.streams).toHaveLength(2));
  expect(screen.getByText('private account-b:session-b')).toBeTruthy();
  expect(f.streams[0]!.signal.aborted).toBe(true);
  expect(f.streams[1]!.signal.aborted).toBe(false);
  expect(await outbox.list('account-a')).toEqual(before);
  expect(await outbox.list('account-b')).toEqual([]);
  f.view.unmount();
  f.client.clear();
});

it('an older in-flight refresh is drained before fresh return proof and a second departure rejects its late resume', async () => {
  const auth = createSession(signedIn());
  const old = deferredProof(),
    fresh = deferredProof();
  auth.session.getRequestAuthorization = vi.fn(async () => {
    await old.promise;
    return authorization;
  });
  auth.session.refresh = vi.fn(async () => fresh.promise);
  const f = renderStreamBoundary(auth);
  // Allow the initial scope authorization; only the return's drain is blocked.
  old.resolve();
  await waitFor(() => expect(f.streams).toHaveLength(1));
  const returningOld = deferredProof();
  auth.session.getRequestAuthorization = vi.fn(async () => {
    await returningOld.promise;
    return authorization;
  });
  act(() => transition('pagehide'));
  act(() => transition('pageshow'));
  expect(auth.session.refresh).not.toHaveBeenCalled();
  expect(screen.queryByText('private account-a:session-a')).toBeNull();
  await act(async () => returningOld.resolve());
  await waitFor(() => expect(auth.session.refresh).toHaveBeenCalledOnce());
  expect(screen.queryByText('private account-a:session-a')).toBeNull();
  act(() => transition('pagehide'));
  await act(async () => {
    auth.publish(signedIn('account-a', 'new-session'));
    fresh.resolve();
  });
  expect(screen.queryByText('private account-a:new-session')).toBeNull();
  expect(f.streams).toHaveLength(1);
  f.view.unmount();
  f.client.clear();
});

it.each(['revoked', 'failed', 'unmounted'] as const)(
  'return proof %s never exposes the old authenticated product',
  async (ending) => {
    const auth = createSession(signedIn());
    const proof = deferredProof();
    auth.session.refresh = vi.fn(async () => {
      await proof.promise;
      if (ending === 'revoked') auth.publish({ status: 'unauthenticated' });
      if (ending === 'failed') throw new TypeError('Failed to fetch');
    });
    const f = renderStreamBoundary(auth);
    await waitFor(() => expect(f.streams).toHaveLength(1));
    act(() => transition('pagehide'));
    act(() => transition('pageshow'));
    await waitFor(() => expect(auth.session.refresh).toHaveBeenCalledOnce());
    if (ending === 'unmounted') f.view.unmount();
    await act(async () => proof.resolve());
    expect(screen.queryByText('private account-a:session-a')).toBeNull();
    expect(f.streams[0]!.signal.aborted).toBe(true);
    if (ending === 'revoked') {
      expect(auth.session.getSnapshot()).toEqual({ status: 'unauthenticated' });
      expect(
        screen.getByRole('heading', { name: 'Log in to Crystal' }),
      ).toBeTruthy();
      expect(f.streams).toHaveLength(1);
    }
    if (ending === 'failed')
      expect(screen.getByRole('alert').textContent).toContain(
        'could not restore your session',
      );
    f.view.unmount();
    f.client.clear();
  },
);

it.each(
  (['bootstrap', 'establish'] as const).flatMap((mode) =>
    (['fresh', 'revoked', 'failed', 'departed', 'unmounted'] as const).map(
      (ending) => ({ mode, ending }),
    ),
  ),
)(
  'final review: pre-departure $mode requires fresh return proof; $ending',
  async ({ mode, ending }) => {
    let oldResolve!: (response: Response) => void;
    let freshResolve!: (response: Response) => void;
    const old = new Promise<Response>((resolve) => {
      oldResolve = resolve;
    });
    const fresh = new Promise<Response>((resolve) => {
      freshResolve = resolve;
    });
    const requests: string[] = [];
    const session = createBrowserAuthSession({
      baseUrl: 'https://api.test',
      fetch: async (input) => {
        const url = String(input);
        requests.push(url);
        if (url.endsWith('/auth/session/refresh'))
          return new Response(null, { status: 204 });
        return requests.filter((r) => r.endsWith('/auth/session')).length === 1
          ? old
          : fresh;
      },
    });
    const opening =
      mode === 'establish' ? session.establish({}) : session.bootstrap();
    const response = (sessionId: string, csrfToken: string) => {
      const snapshot = signedIn('account-a', sessionId);
      if (snapshot.status !== 'authenticated')
        throw new Error('Authenticated fixture required');
      return Response.json({
        principal: snapshot.principal,
        expiresAt: snapshot.expiresAt,
        refreshAfter: snapshot.refreshAfter,
        providers: snapshot.providers,
        csrfToken,
      });
    };
    const view = renderBoundary(session);
    await waitFor(() =>
      expect(requests.filter((r) => r.endsWith('/auth/session'))).toHaveLength(
        1,
      ),
    );
    act(() => transition('pagehide'));
    act(() => transition('pageshow'));
    await act(async () => {
      oldResolve(response('session-a', 'old-proof'));
      await opening;
    });
    expect(screen.queryByText('authenticated product')).toBeNull();
    await waitFor(() =>
      expect(requests.filter((r) => r.endsWith('/auth/session'))).toHaveLength(
        2,
      ),
    );
    expect(
      requests.filter((r) => r.endsWith('/auth/session/refresh')),
    ).toHaveLength(1);
    if (ending === 'departed') act(() => transition('pagehide'));
    if (ending === 'unmounted') view.unmount();
    await act(async () => {
      freshResolve(
        ending === 'revoked'
          ? new Response(null, { status: 401 })
          : ending === 'failed'
            ? new Response(null, { status: 503 })
            : response('fresh-session', 'fresh-proof'),
      );
    });
    if (ending === 'fresh') {
      await screen.findByText('authenticated product');
      expect(session.getSnapshot()).toMatchObject({
        status: 'authenticated',
        principal: { sessionId: 'fresh-session' },
      });
    } else {
      expect(screen.queryByText('authenticated product')).toBeNull();
      if (ending === 'failed')
        expect(screen.getByRole('alert').textContent).toContain(
          'could not restore your session',
        );
      if (ending === 'revoked')
        expect(session.getSnapshot()).toMatchObject({
          status: 'unauthenticated',
        });
    }
    view.unmount();
    session.invalidate();
  },
);

it('final review: an older bootstrap overlapping establish cannot replace completed fresh return proof', async () => {
  let oldResolve!: (response: Response) => void;
  let issuedResolve!: (response: Response) => void;
  let freshResolve!: (response: Response) => void;
  const replies = [
    new Promise<Response>((r) => {
      oldResolve = r;
    }),
    new Promise<Response>((r) => {
      issuedResolve = r;
    }),
    new Promise<Response>((r) => {
      freshResolve = r;
    }),
  ];
  let reads = 0;
  const session = createBrowserAuthSession({
    baseUrl: 'https://api.test',
    fetch: async (input) =>
      String(input).endsWith('/auth/session/refresh')
        ? new Response(null, { status: 204 })
        : replies[reads++]!,
  });
  const response = (account: string, sid: string) => {
    const snapshot = signedIn(account, sid);
    if (snapshot.status !== 'authenticated')
      throw new Error('Authenticated fixture required');
    return Response.json({
      principal: snapshot.principal,
      expiresAt: snapshot.expiresAt,
      refreshAfter: snapshot.refreshAfter,
      providers: snapshot.providers,
      csrfToken: 'proof-' + sid,
    });
  };
  const old = session.bootstrap();
  await waitFor(() => expect(reads).toBe(1));
  const issued = session.establish({});
  const view = renderBoundary(session);
  act(() => transition('pagehide'));
  act(() => transition('pageshow'));
  await act(async () => {
    issuedResolve(response('account-b', 'issued-b'));
    await issued;
  });
  await waitFor(() => expect(reads).toBe(3));
  expect(screen.queryByText('authenticated product')).toBeNull();
  await act(async () => freshResolve(response('account-b', 'fresh-b')));
  await screen.findByText('authenticated product');
  expect(session.getSnapshot()).toMatchObject({
    status: 'authenticated',
    principal: { userId: 'account-b', sessionId: 'fresh-b' },
  });
  await act(async () => {
    oldResolve(response('account-a', 'old-a'));
    await old;
  });
  expect(session.getSnapshot()).toMatchObject({
    status: 'authenticated',
    principal: { userId: 'account-b', sessionId: 'fresh-b' },
  });
  view.unmount();
  session.invalidate();
});
it('replaces a completed cold confirmation route before exposing the product so sign-out cannot reopen the spent link', async () => {
  window.history.replaceState(null, '', '/auth/confirm?token=spent-link');
  const auth = createSession({
    status: 'authenticated',
    expiresAt: 1800000,
    refreshAfter: 1350000,
    providers: [],
    principal: {
      userId: 'user',
      sessionId: 'session',
      email: 'user@crystal.test',
      roles: ['user'],
    },
  });
  try {
    renderBoundary(auth.session);
    await screen.findByText('authenticated product');
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
  } finally {
    window.history.replaceState(null, '', '/');
  }
});
