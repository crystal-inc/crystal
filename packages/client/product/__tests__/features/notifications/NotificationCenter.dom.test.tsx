import { webcrypto } from 'node:crypto';
import { transferableAbortController } from 'node:util';
import { cleanup, render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { createFakeWorkspaceCatalog } from '../workspace-catalog/_fakeCatalog';
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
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
});
const clients: QueryClient[] = [];
const scopes: ReturnType<typeof createHostedCatalogScope>[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  scopes.splice(0).forEach((s) => s.destroy());
  vi.unstubAllGlobals();
});
function fixture(children: ReactNode) {
  const fake = createFakeWorkspaceCatalog();
  const calls: { path: string; input: Record<string, unknown> }[] = [];
  const handlers = new Map<
    string,
    (input: Record<string, unknown>) => unknown
  >();
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
    fetch: async (request) => {
      const req = new Request(request);
      const path = new URL(req.url).pathname.replace('/rpc/', '');
      const { json: input }: { json: Record<string, unknown> } =
        await req.json();
      calls.push({ path, input });
      const handler = handlers.get(path);
      if (!handler) throw new Error(`Unexpected ${path}`);
      const value = await handler(input);
      return value instanceof Response ? value : Response.json({ json: value });
    },
  });
  scopes.push(scope);
  const hosted = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const value = {
    catalog: fake.catalog,
    identity: fake.identity,
    hosted,
    queryOptions: {
      retry: false as const,
      staleTime: Infinity,
      networkMode: 'always' as const,
      refetchOnWindowFocus: false,
    },
    mutationOptions: { retry: false as const, networkMode: 'always' as const },
  };
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceCatalogContext value={{ status: 'ready', value }}>
        {children}
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
  return {
    view,
    calls,
    handlers,
    scope,
    client,
    hosted,
    user: userEvent.setup(),
    fake,
  };
}

it('personal inbox marks read and clears synchronously on session retirement', async () => {
  const { NotificationCenter } =
    await import('@/features/notifications/ui/NotificationCenter');
  const f = fixture(<NotificationCenter />);
  let readAt: null | number = null;
  f.handlers.set('notifications/list', () => ({
    items: [
      {
        id: 'note',
        kind: 'invitation',
        resource: null,
        invitationId: 'invite',
        readAt,
        createdAt: 1,
      },
    ],
    next: null,
  }));
  f.handlers.set('notifications/markRead', () => {
    readAt = 2;
    return { ok: true };
  });
  await f.user.click(
    await screen.findByRole('button', { name: 'Mark as read' }),
  );
  await waitFor(() =>
    expect(
      f.calls.find((c) => c.path === 'notifications/markRead')?.input,
    ).toEqual({ notificationId: 'note' }),
  );
  act(() => f.scope.destroy());
  expect(screen.queryByText('Invitation')).toBeNull();
});

it('inbox follows paging and remote resource events while keeping team activity separate', async () => {
  const { NotificationCenter } =
    await import('@/features/notifications/ui/NotificationCenter');
  const f = fixture(<NotificationCenter />);
  let kind = 'invitation';
  f.handlers.set('notifications/list', (input) => ({
    items: [
      {
        id: (input.page as { after: string | null }).after ? 'second' : 'first',
        kind,
        resource: null,
        invitationId: null,
        readAt: null,
        createdAt: 1,
      },
    ],
    next: (input.page as { after: string | null }).after ? null : 'next',
  }));
  await waitFor(() =>
    expect(screen.getAllByText('Invitation')).toHaveLength(2),
  );
  kind = 'sharing-changed';
  await act(async () => {
    await f.client.invalidateQueries({ queryKey: ['workspace-catalog'] });
  });
  await waitFor(() =>
    expect(screen.getAllByText('Sharing changed')).toHaveLength(2),
  );
  expect(f.calls.some((c) => c.path === 'notifications/teamActivity')).toBe(
    false,
  );
});
it('late inbox results never reappear after retirement', async () => {
  const { NotificationCenter } =
    await import('@/features/notifications/ui/NotificationCenter');
  const f = fixture(<NotificationCenter />);
  let resolve!: (value: unknown) => void;
  f.handlers.set(
    'notifications/list',
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  act(() => f.scope.destroy());
  await act(async () =>
    resolve({
      items: [
        {
          id: 'old',
          kind: 'invitation',
          resource: null,
          invitationId: null,
          readAt: null,
          createdAt: 1,
        },
      ],
      next: null,
    }),
  );
  expect(screen.queryByText('Invitation')).toBeNull();
  expect(screen.getByText(/unavailable for this session/)).toBeTruthy();
});
it('team activity uses the separately authorized administrative feed and supports denial retry', async () => {
  const { TeamActivity } =
    await import('@/features/notifications/ui/TeamActivity');
  const f = fixture(<TeamActivity teamId='team' />);
  f.handlers.set('notifications/teamActivity', () =>
    Response.json(
      { json: { code: 'FORBIDDEN', status: 403, message: 'denied' } },
      { status: 403 },
    ),
  );
  await screen.findByText(/available to team administrators/);
  expect(f.calls.some((c) => c.path === 'notifications/list')).toBe(false);
  f.handlers.set('notifications/teamActivity', () => ({
    items: [
      {
        seq: 1,
        kind: 'project.transferred',
        resource: { kind: 'project', id: 'p' },
        actorId: null,
        createdAt: 1,
      },
    ],
    next: null,
  }));
  await f.user.click(screen.getByRole('button', { name: 'Retry activity' }));
  await screen.findByText(/project.transferred/);
  expect(f.calls[0]?.input.teamId).toBe('team');
});
