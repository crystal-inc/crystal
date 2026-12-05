import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { hostedWorkspaceCacheKey } from '@/features/workspace-catalog/resourceLinkContext';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import {
  createFakeAuthServer,
  BASE_URL,
} from '../features/auth/_fakeAuthServer';
import '../features/onboarding/_existingAccountRpc';
import { StrictMode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { transferableAbortController } from 'node:util';
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import {
  RequireWorkspaceCatalog,
  useWorkspaceSummary,
} from '@/features/workspace-catalog';
import { signedInProductAuth } from '../features/auth/_testProductRuntime';
import { createFakeWorkspaceCatalog } from '../features/workspace-catalog/_fakeCatalog';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { WorkspaceDoc } from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import { openHostedWorkspaceCatalog } from '@/features/workspace-catalog/hostedCatalogApi';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import type {
  WorkspaceId,
  TeamId,
  TeamSummary,
  ProjectId,
} from '@repo/workspace';

vi.mock(
  '@/features/editor/core/workspace/WorkspaceRealtimeProvider',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceRealtimeProvider')
    >()),
    WorkspaceRealtimeProvider: ({
      children,
      endpoint,
    }: {
      children: React.ReactNode;
      endpoint: string;
    }) => (
      <div data-testid='realtime' data-endpoint={endpoint}>
        {children}
      </div>
    ),
  }),
);
vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: () => null,
}));
vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));

const disposals: (() => void)[] = [];
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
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
afterEach(() => {
  cleanup();
  disposals.splice(0).forEach((dispose) => dispose());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function mutableAuth(
  initial: BrowserAuthSnapshot = { status: 'unauthenticated' },
) {
  const original = signedInProductAuth();
  let snapshot = initial;
  const listeners = new Set<() => void>();
  return {
    auth: {
      ...original,
      session: {
        ...original.session,
        bootstrap: vi.fn(async () => {
          expect(window.location.search).not.toContain('token=');
        }),
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    publish(next: BrowserAuthSnapshot) {
      snapshot = next;
      listeners.forEach((listener) => listener());
    },
  };
}
// The real editor reads the catalog only under its own gate (it opens without
// one); the stand-in does the same, so it never races the catalog opening.
function Editor({ workspaceId }: { workspaceId: string }) {
  return (
    <RequireWorkspaceCatalog>
      <EditorContent workspaceId={workspaceId} />
    </RequireWorkspaceCatalog>
  );
}
function EditorContent({ workspaceId }: { workspaceId: string }) {
  const { route } = useNavigation();
  const summary = useWorkspaceSummary(workspaceId);
  return (
    <>
      <output aria-label='route'>{JSON.stringify(route)}</output>
      <p>{summary.data?.name}</p>
      <output aria-label='resource context'>
        {JSON.stringify(summary.data?.location)}
      </output>
    </>
  );
}
function fixture(auth = signedInProductAuth()) {
  const fake = createFakeWorkspaceCatalog();
  vi.mocked(fake.catalog.getCurrentTeam).mockResolvedValue(null);
  const local = createTestProductServices();
  return {
    fake,
    composition: createTestProductComposition({
      screens: { editor: Editor },
      services: {
        ...local,
        auth,
        workspaceCatalog: {
          ...local.workspaceCatalog,
          createWorkspaceCatalog: async () => fake.catalog,
        },
      },
    }),
  };
}
it('deep link survives sign-in and selects its resource context; missing membership does not redirect a guest away', async () => {
  window.history.replaceState(
    null,
    '',
    '/workspace/guest-file?linkId=guest-proof',
  );
  const session = mutableAuth();
  const f = fixture(session.auth);
  vi.mocked(f.fake.catalog.getWorkspace).mockResolvedValue({
    id: 'guest-file' as WorkspaceId,
    name: 'Guest design',
    location: {
      kind: 'project',
      teamId: 'external-team',
      projectId: 'external-project',
    },
    createdBy: 'owner',
    updatedBy: 'owner',
    createdAt: 1,
    updatedAt: 1,
    sortKey: 'a',
    trashedAt: null,
    lastOpenedAt: null,
    thumbnail: null,
  } as never);
  render(<ProductApp composition={f.composition} />);
  expect(
    await screen.findByRole('heading', { name: 'Log in to Crystal' }),
  ).toBeDefined();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Sign up' }));
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  await act(async () =>
    session.publish(signedInProductAuth().session.getSnapshot()),
  );
  expect(await screen.findByText('Guest design')).toBeDefined();
  expect(JSON.parse(screen.getByLabelText('route').textContent!)).toMatchObject(
    { screen: 'editor', workspaceId: 'guest-file', linkId: 'guest-proof' },
  );
  expect(screen.getByLabelText('resource context').textContent).toContain(
    'external-team',
  );
  expect(screen.getByTestId('realtime').dataset.endpoint).toContain(
    'linkId=guest-proof',
  );
  expect(f.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
  expect(window.location.pathname).toBe('/editor/guest-file');
});
it('sanitizes invitation history synchronously before auth bootstrap, including StrictMode and reload', async () => {
  window.history.replaceState(null, '', '/invitations?token=mail-proof');
  const session = mutableAuth();
  const f = fixture(session.auth);
  const mounted = render(
    <StrictMode>
      <ProductApp composition={f.composition} />
    </StrictMode>,
  );
  expect(session.auth.session.bootstrap).toHaveBeenCalled();
  expect(window.location.search).toBe('');
  expect(window.location.hash).toBe('#token=mail-proof');
  mounted.unmount();
  render(<ProductApp composition={f.composition} />);
  expect(window.location.hash).toBe('#token=mail-proof');
});
const capabilities = {
  canView: true,
  canEdit: false,
  canManageAccess: false,
  canTransfer: false,
  canTrash: false,
  canRestore: false,
  canExport: true,
  canCreateChild: false,
};
function hostedFixture(
  auth = signedInProductAuth(),
  intercept?: (request: Request) => Promise<Response> | undefined,
) {
  const f = fixture(auth);
  const calls: Request[] = [];
  const invitation = {
    id: 'invite',
    resource: { kind: 'workspace', id: 'guest-file' },
    email: 'test@crystal.local',
    level: 'view',
    teamRole: null,
    status: 'pending',
    expiresAt: 9999999999999,
    createdAt: 1,
    invitedBy: 'owner',
  };
  const fetch = vi.fn(async (request: Request) => {
    calls.push(request);
    expect(window.location.search).not.toContain('token=');
    const intercepted = intercept?.(request);
    if (intercepted) return intercepted;
    const path = new URL(request.url).pathname;
    if (path.endsWith('/invitations/inspect'))
      return Response.json({ json: invitation });
    if (path.endsWith('/invitations/accept'))
      return Response.json({
        json: { resource: invitation.resource, status: 'accepted' },
      });
    if (path.endsWith('/projects/get'))
      return Response.json({
        json: {
          id: 'guest-project',
          teamId: 'external-team',
          name: 'External project',
          description: null,
          sortKey: 'a',
          createdBy: 'owner',
          updatedBy: 'owner',
          createdAt: 1,
          updatedAt: 1,
          trashedAt: null,
          teamAccess: 'invited-only',
          revision: 1,
          capabilities,
        },
      });
    if (path.endsWith('/projects/list'))
      return Response.json({ json: { items: [], next: null } });
    if (path.endsWith('/trash/list'))
      return Response.json({ json: { items: [], next: null } });
    throw new Error(`Unexpected route RPC ${path}`);
  });
  const scope = createHostedCatalogScope({
    baseUrl: 'https://crystal.test',
    session: auth.session,
    fetch,
  });
  disposals.push(scope.destroy);
  const runtime = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
  };
  return {
    ...f,
    calls,
    runtime,
    composition: {
      ...f.composition,
      createServices(
        context: import('@/features/product-access/ProductAccessProvider').ProductRuntimeContext,
        queryClient: import('@tanstack/react-query').QueryClient,
      ) {
        const services = f.composition.createServices(context, queryClient);
        return {
          ...services,
          workspaceCatalog: {
            ...services.workspaceCatalog,
            getHostedRuntime: () => runtime,
          },
        };
      },
    },
  };
}
it('opens an actual server project alias for a nonmember using the guarded hosted runtime and ignores selected team', async () => {
  window.history.replaceState(
    null,
    '',
    '/project/guest-project?linkId=project-proof',
  );
  const f = hostedFixture();
  vi.mocked(f.fake.catalog.listWorkspaces).mockResolvedValue([
    {
      id: 'child-file',
      name: 'Shared child',
      location: {
        kind: 'project',
        teamId: 'external-team',
        projectId: 'guest-project',
      },
      createdBy: 'owner',
      updatedBy: 'owner',
      createdAt: 1,
      updatedAt: 1,
      sortKey: 'a',
      trashedAt: null,
      lastOpenedAt: null,
      thumbnail: null,
    },
  ] as never);
  render(<ProductApp composition={f.composition} />);
  expect(
    await screen.findByRole('heading', { name: 'External project' }),
  ).toBeDefined();
  const read = f.calls.find((call) => call.url.endsWith('/projects/get'));
  expect(read?.headers.get('x-crystal-resource-link')).toBe('project-proof');
  expect(read?.headers.get('x-crystal-csrf')).toBe('test-csrf-proof');
  expect(f.fake.catalog.listProjects).not.toHaveBeenCalled();
  expect(f.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: 'New file' }).hasAttribute('disabled'),
  ).toBe(true);
  expect(
    f.runtime.links.capture({ kind: 'workspace', id: 'child-file' }).linkId,
  ).toBe('project-proof');
  await userEvent
    .setup()
    .click(await screen.findByRole('link', { name: /Open Shared child/ }));
  await screen.findByTestId('realtime');
  expect(screen.getByTestId('realtime').dataset.endpoint).toContain(
    'linkId=project-proof',
  );
});
it('inspects a recipient invitation after authentication and accepts only on explicit action', async () => {
  window.history.replaceState(null, '', '/invitations?token=mail-proof');
  const f = hostedFixture();
  render(<ProductApp composition={f.composition} />);
  const button = await screen.findByRole('button', {
    name: 'Accept invitation',
  });
  expect(
    f.calls.filter((call) => call.url.endsWith('/invitations/inspect')),
  ).toHaveLength(1);
  expect(f.calls.some((call) => call.url.endsWith('/invitations/accept'))).toBe(
    false,
  );
  await userEvent.setup().click(button);
  await waitFor(() => expect(screen.getByTestId('realtime')).toBeDefined());
  expect(
    f.calls.filter((call) => call.url.endsWith('/invitations/accept')),
  ).toHaveLength(1);
  expect(window.location.pathname).toBe('/editor/guest-file');
  expect(window.location.hash).toBe('');
});
it('personal Drafts and Recents remain reachable without a team and Drafts writes null selection', async () => {
  const f = fixture();
  render(<ProductApp composition={f.composition} />);
  await screen.findByRole('heading', { name: 'Recents' });
  await userEvent.setup().click(screen.getByRole('button', { name: 'Drafts' }));
  await screen.findByRole('heading', { name: 'Drafts' });
  expect(f.fake.catalog.setCurrentTeam).toHaveBeenCalledWith(null);
  expect(f.fake.catalog.listWorkspaces).toHaveBeenCalledWith({
    kind: 'drafts',
    userId: f.fake.identity.userId,
  });
  await userEvent
    .setup()
    .click(screen.getByRole('button', { name: 'Recents' }));
  await screen.findByRole('heading', { name: 'Recents' });
  expect(f.fake.catalog.listWorkspaces).toHaveBeenCalledWith({
    kind: 'recent',
    teamId: null,
    userId: f.fake.identity.userId,
  });
});

it.each([
  '/workspace/guest-file?linkId=share-proof',
  '/invitations?token=invitation-proof',
])('keeps %s in the opener during browser provider sign-in', async (path) => {
  window.history.replaceState(null, '', path);
  const session = mutableAuth();
  const auth = {
    ...session.auth,
    api: {
      ...session.auth.api,
      listProviders: async () => ({
        ok: true as const,
        providers: [
          {
            provider: 'google',
            displayName: 'Google',
            startUrl: '/auth/oidc/google/start',
          },
        ],
      }),
    },
  };
  const f = fixture(auth);
  let popupUrl = 'https://provider.test/login';
  const close = vi.fn();
  const popup = {
    closed: false,
    close,
    get location() {
      return new URL(popupUrl);
    },
  };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as never);
  const mounted = render(<ProductApp composition={f.composition} />);
  const button = await screen.findByRole('button', {
    name: 'Continue with Google',
  });
  const before = session.auth.session.bootstrap.mock.calls.length;
  await userEvent.setup().click(button);
  expect(open).toHaveBeenCalledOnce();
  const requested = new URL(String(open.mock.calls[0]?.[0]));
  expect(requested.searchParams.get('returnTo')).toBe(window.location.origin);
  expect(requested.href).not.toMatch(/share-proof|invitation-proof/);
  expect(session.auth.session.bootstrap).toHaveBeenCalledTimes(before);
  popupUrl = window.location.origin + '/';
  await waitFor(() =>
    expect(session.auth.session.bootstrap).toHaveBeenCalledTimes(before + 1),
  );
  expect(close).toHaveBeenCalled();
  expect(window.location.pathname).toBe(
    path.startsWith('/workspace') ? '/workspace/guest-file' : '/invitations',
  );
  if (path.startsWith('/invitations'))
    expect(window.location.hash).toBe('#token=invitation-proof');
  mounted.unmount();
  open.mockRestore();
});

it.each([
  '/workspace/guest-file?linkId=share-proof',
  '/invitations?token=invitation-proof',
])('verifies the returned cookie session before resuming %s', async (path) => {
  window.history.replaceState(null, '', path);
  const server = createFakeAuthServer({
    providers: [
      {
        provider: 'google',
        displayName: 'Google',
        startUrl: BASE_URL + '/auth/oidc/google/start',
      },
    ],
  });
  server.addAccount('guest@crystal.test', 'correct horse battery');
  const session = createBrowserAuthSession({
    baseUrl: BASE_URL,
    fetch: server.fetch,
  });
  disposals.push(session.invalidate);
  const api = createPasswordAuthApi({ baseUrl: BASE_URL, fetch: server.fetch });
  const f = fixture({ session, api });
  let popupUrl = 'https://provider.test/';
  const popup = {
    closed: false,
    close: vi.fn(),
    get location() {
      return new URL(popupUrl);
    },
  };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as never);
  render(<ProductApp composition={f.composition} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Sign up' }));
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  await user.click(
    await screen.findByRole('button', { name: 'Continue with Google' }),
  );
  expect(session.getSnapshot().status).toBe('unauthenticated');
  // The popup's server-side login changes the cookie jar, not the opener's session state.
  await api.signIn({
    email: 'guest@crystal.test',
    password: 'correct horse battery',
  });
  expect(session.getSnapshot().status).toBe('unauthenticated');
  popupUrl = window.location.origin + '/';
  await waitFor(() =>
    expect(session.getSnapshot().status).toBe('authenticated'),
  );
  if (path.startsWith('/workspace')) {
    await screen.findByTestId('realtime');
    const route = await screen.findByLabelText('route');
    expect(JSON.parse(route.textContent!)).toMatchObject({
      screen: 'editor',
      workspaceId: 'guest-file',
      linkId: 'share-proof',
    });
    expect(screen.getByTestId('realtime').dataset.endpoint).toContain(
      'share-proof',
    );
  } else {
    await screen.findByRole('main', { name: 'Invitation' });
    expect(window.location.hash).toBe('#token=invitation-proof');
  }
  expect(
    server.received.filter((request) => request === 'GET /auth/session'),
  ).toHaveLength(2);
  open.mockRestore();
});
it.each(['unmount', 'cancel', 'supersede'] as const)(
  'does not verify an old provider attempt after %s',
  async (action) => {
    window.history.replaceState(null, '', '/invitations#token=secret');
    const session = mutableAuth();
    const auth = {
      ...session.auth,
      api: {
        ...session.auth.api,
        listProviders: async () => ({
          ok: true as const,
          providers: [
            {
              provider: 'google',
              displayName: 'Google',
              startUrl: '/auth/oidc/google/start',
            },
          ],
        }),
      },
    };
    const f = fixture(auth);
    let popupUrl = 'https://provider.test/';
    const popup = {
      closed: false,
      close: vi.fn(),
      get location() {
        return new URL(popupUrl);
      },
    };
    const second = {
      closed: false,
      close: vi.fn(),
      location: new URL('https://provider.test/'),
    };
    const open = vi
      .spyOn(window, 'open')
      .mockReturnValueOnce(popup as never)
      .mockReturnValue(second as never);
    const mounted = render(<ProductApp composition={f.composition} />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Continue with Google' }),
    );
    const before = session.auth.session.bootstrap.mock.calls.length;
    if (action === 'unmount') mounted.unmount();
    else if (action === 'cancel')
      await user.click(screen.getByRole('button', { name: 'Cancel sign-in' }));
    else
      await user.click(
        screen.getByRole('button', { name: 'Continue with Google' }),
      );
    popupUrl = window.location.origin + '/';
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(popup.close).toHaveBeenCalled();
    expect(session.auth.session.bootstrap).toHaveBeenCalledTimes(before);
    mounted.unmount();
    open.mockRestore();
  },
);

it('renders independent team context and keeps personal selection after a full product remount', async () => {
  const f = fixture();
  const teams: TeamSummary[] = ['Alpha', 'Beta'].map((name) => ({
    ...f.fake.team,
    id: name as TeamId,
    name,
    authority: 'local',
    description: null,
    avatar: null,
    role: null,
    contentAccess: null,
    capabilities: null,
  }));
  let selected: TeamSummary | null = teams[0]!;
  vi.mocked(f.fake.catalog.listTeams).mockResolvedValue(teams);
  vi.mocked(f.fake.catalog.getCurrentTeam).mockImplementation(
    async () => selected,
  );
  vi.mocked(f.fake.catalog.setCurrentTeam).mockImplementation(async (id) => {
    selected = teams.find((team) => team.id === id) ?? null;
  });
  const mounted = render(<ProductApp composition={f.composition} />);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: /^Switch team:/ }),
  );
  await user.click(await screen.findByRole('menuitem', { name: 'Beta' }));
  await screen.findByRole('heading', { name: 'Beta' });
  expect(f.fake.catalog.listProjects).toHaveBeenCalledWith('Beta');
  // Team route and switcher share the same list query instead of refetching membership.
  expect(f.fake.catalog.listTeams).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: 'Team settings' }));
  await screen.findByRole('heading', { name: 'Beta settings' });
  await user.click(screen.getByRole('button', { name: 'Drafts' }));
  await screen.findByRole('heading', { name: 'Drafts' });
  expect(selected).toBeNull();
  mounted.unmount();
  render(<ProductApp composition={f.composition} />);
  await screen.findByRole('heading', { name: 'Drafts' });
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /^Switch team:/ }).textContent,
    ).toContain('Personal'),
  );
  expect(f.fake.catalog.setCurrentTeam).toHaveBeenCalledTimes(2);
});
it('loads personal shared, favorites and trash entries without a team', async () => {
  window.history.replaceState(null, '', '/shared-with-me');
  const f = hostedFixture();
  render(<ProductApp composition={f.composition} />);

  await screen.findByRole('heading', { name: 'Shared with me' });
  await waitFor(() =>
    expect(f.fake.catalog.listWorkspaces).toHaveBeenCalledWith({
      kind: 'shared-with-me',
      userId: f.fake.identity.userId,
    }),
  );
  const sidebar = screen.getByRole('navigation', {
    name: 'Dashboard navigation',
  });
  act(() => {
    window.history.pushState(null, '', '/favorites');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await screen.findByRole('heading', { name: 'Favorites' });
  await waitFor(() =>
    expect(f.fake.catalog.listWorkspaces).toHaveBeenCalledWith({
      kind: 'favorites',
      userId: f.fake.identity.userId,
    }),
  );

  act(() => {
    window.history.pushState(null, '', '/trash');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  const trash = await screen.findByRole('region', { name: 'Personal trash' });
  expect(
    within(trash).getByRole('heading', { name: 'Personal trash' }),
  ).toBeDefined();
  await waitFor(() =>
    expect(f.calls.some((call) => call.url.endsWith('/trash/list'))).toBe(true),
  );
  expect(screen.getByRole('navigation', { name: 'Dashboard navigation' })).toBe(
    sidebar,
  );
  expect(f.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
});

it('keeps the legacy project collection and creation when a hosted runtime selects capability 1', async () => {
  window.history.replaceState(null, '', '/projects/legacy-project');
  const f = hostedFixture();
  vi.mocked(f.fake.catalog.getCurrentTeam).mockResolvedValue(f.fake.team);
  vi.mocked(f.fake.catalog.listProjects).mockResolvedValue([
    {
      id: 'legacy-project' as ProjectId,
      teamId: f.fake.team.id,
      name: 'Legacy project',
      sortKey: 'a',
      createdBy: f.fake.identity.userId,
      updatedBy: f.fake.identity.userId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    },
  ]);
  const composition = {
    ...f.composition,
    createServices(
      context: import('@/features/product-access/ProductAccessProvider').ProductRuntimeContext,
      queryClient: QueryClient,
    ) {
      const services = f.composition.createServices(context, queryClient);
      return {
        ...services,
        workspaceCatalog: {
          ...services.workspaceCatalog,
          getHostedRuntime: () => ({ ...f.runtime, version: 1 as const }),
        },
      };
    },
  };
  render(<ProductApp composition={composition} />);
  expect(
    await screen.findByRole('region', {
      name: 'Legacy project file collection',
    }),
  ).toBeDefined();
  expect(screen.getByRole('button', { name: 'New file' })).toBeDefined();
  // The project's importers are in the bar's Import menu.
  await userEvent.click(screen.getByRole('button', { name: /^Import into / }));
  expect(screen.getByRole('button', { name: 'Import .fig' })).toBeDefined();
  await userEvent.click(screen.getByRole('button', { name: 'New file' }));
  await waitFor(() =>
    expect(f.fake.catalog.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        location: {
          kind: 'project',
          teamId: f.fake.team.id,
          projectId: 'legacy-project',
        },
      }),
    ),
  );
  expect(f.calls).toHaveLength(0);
});

function deferredResult<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
it.each(['home', 'replacement token'] as const)(
  'does not navigate after accepting an invitation whose landing left for %s',
  async (destination) => {
    window.history.replaceState(null, '', '/invitations#token=first-token');
    const accepted = deferredResult<Response>();
    const f = hostedFixture(undefined, (request) =>
      request.url.endsWith('/invitations/accept')
        ? accepted.promise
        : undefined,
    );
    render(<ProductApp composition={f.composition} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept invitation' }),
    );
    await waitFor(() =>
      expect(
        f.calls.some((call) => call.url.endsWith('/invitations/accept')),
      ).toBe(true),
    );
    if (destination === 'home') {
      await userEvent.click(
        screen.getByRole('button', { name: 'Go to dashboard' }),
      );
      await screen.findByRole('heading', { name: 'Recents' });
    } else {
      await act(async () => {
        window.history.pushState(null, '', '/invitations#token=second-token');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await screen.findByRole('button', { name: 'Accept invitation' });
    }
    const finalAddress = window.location.href;
    await act(async () => {
      accepted.resolve(
        Response.json({
          json: {
            resource: { kind: 'workspace', id: 'accepted-first' },
            status: 'accepted',
          },
        }),
      );
      await accepted.promise;
    });
    await waitFor(() =>
      expect(
        f.calls.filter((call) => call.url.endsWith('/invitations/accept')),
      ).toHaveLength(1),
    );
    expect(window.location.href).toBe(finalAddress);
  },
);
it.each(['account', 'session'] as const)(
  'does not navigate from old team selection after %s replacement during invalidation',
  async (change) => {
    window.history.replaceState(null, '', '/drafts');
    const initial = signedInProductAuth().session.getSnapshot();
    if (initial.status !== 'authenticated')
      throw new Error('Expected authenticated fixture');
    const session = mutableAuth(initial);
    const f = hostedFixture(session.auth);
    vi.mocked(f.fake.catalog.listTeams).mockResolvedValue([
      {
        ...f.fake.team,
        id: 'Beta' as TeamId,
        name: 'Beta',
        authority: 'local',
        description: null,
        avatar: null,
        role: null,
        contentAccess: null,
        capabilities: null,
      },
    ]);
    const invalidation = deferredResult<void>();
    const realInvalidate = QueryClient.prototype.invalidateQueries;
    const invalidate = vi
      .spyOn(QueryClient.prototype, 'invalidateQueries')
      .mockImplementation(async function (this: QueryClient, ...args) {
        await realInvalidate.apply(this, args);
        await invalidation.promise;
      });
    render(<ProductApp composition={f.composition} />);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Switch team:/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Beta' }),
    );
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    await act(async () =>
      session.publish({
        ...initial,
        principal: {
          ...initial.principal,
          ...(change === 'account' ? { userId: 'replacement-user' } : {}),
          sessionId: 'replacement-session',
        },
      }),
    );
    await act(async () => {
      invalidation.resolve();
      await invalidation.promise;
    });
    expect(f.fake.catalog.setCurrentTeam).toHaveBeenCalledWith('Beta');
    expect(window.location.pathname).toBe('/drafts');
    invalidate.mockRestore();
  },
);

it('carries a captured edit link through real hosted creation and the returned child materialization and origin', async () => {
  window.history.replaceState(
    null,
    '',
    '/project/parent-project?linkId=creation-proof',
  );
  const auth = signedInProductAuth();
  const calls: Request[] = [];
  const created = deferredResult<Response>();
  let childId = '';
  const child = () => ({
    id: childId,
    name: 'Untitled',
    location: {
      kind: 'project',
      teamId: 'external-team',
      projectId: 'parent-project',
    },
    sortKey: 'a',
    createdBy: 'test-user',
    updatedBy: 'test-user',
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: null,
    thumbnail: null,
    revision: 1,
    projectAccess: 'inherit',
    capabilities: { ...capabilities, canEdit: true },
  });
  const opened = await openHostedWorkspaceCatalog({
    baseUrl: 'https://crystal.test',
    session: auth.session,
    fetch: async (request) => {
      calls.push(request);
      const path = new URL(request.url).pathname;
      if (path.endsWith('/bootstrap'))
        return Response.json({
          userId: 'test-user',
          selectedTeamId: null,
          capabilities: { catalog: 2, teamsEnabled: true },
        });
      if (path.endsWith('/teams/list')) return Response.json({ json: [] });
      if (path.endsWith('/projects/get'))
        return Response.json({
          json: {
            id: 'parent-project',
            teamId: 'external-team',
            name: 'Editable linked parent',
            description: null,
            sortKey: 'a',
            createdBy: 'owner',
            updatedBy: 'owner',
            createdAt: 1,
            updatedAt: 1,
            trashedAt: null,
            teamAccess: 'invited-only',
            revision: 1,
            capabilities: {
              ...capabilities,
              canEdit: true,
              canCreateChild: true,
            },
          },
        });
      if (path.endsWith('/workspaces/list'))
        return Response.json({ json: { items: [], next: null } });
      if (path.endsWith('/workspaces/create')) {
        const payload = await request.clone().json();
        childId = payload.json.id;
        return created.promise;
      }
      if (path.endsWith('/workspaces/get'))
        return Response.json({ json: child() });
      if (path.endsWith('/workspaces/recordVisit'))
        return Response.json({ json: { ok: true } });
      return new Response(null, { status: 404 });
    },
  });
  disposals.push(() => {
    void opened.catalog.destroy();
  });
  const local = createTestProductServices();
  const mounted = render(
    <ProductApp
      composition={createTestProductComposition({
        screens: { editor: Editor },
        services: {
          ...local,
          auth,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => opened.catalog,
            getHostedRuntime: () => opened.runtime,
          },
        },
      })}
    />,
  );
  try {
    await screen.findByRole('button', { name: 'New file' });
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'New file' })
          .hasAttribute('disabled'),
      ).toBe(false),
    );
    await userEvent.click(screen.getByRole('button', { name: 'New file' }));
    await waitFor(() => expect(childId).not.toBe(''));
    const request = calls.find((call) =>
      call.url.endsWith('/workspaces/create'),
    )!;
    expect(request.headers.get('x-crystal-resource-link')).toBe(
      'creation-proof',
    );
    expect(
      opened.runtime.links.capture({ kind: 'workspace', id: childId }).linkId,
    ).toBeUndefined();
    opened.runtime.links.remember(
      window.location.origin +
        '/project/parent-project?linkId=replacement-proof',
    );
    await act(async () => {
      created.resolve(Response.json({ json: child() }));
      await created.promise;
    });
    await screen.findByTestId('realtime');
    expect(window.location.pathname).toBe('/editor/' + childId);
    expect(screen.getByTestId('realtime').dataset.endpoint).toContain(
      'linkId=creation-proof',
    );
    expect(
      opened.runtime.links.capture({ kind: 'workspace', id: childId }).linkId,
    ).toBe('creation-proof');
    expect(
      calls.filter((call) => call.url.endsWith('/workspaces/create')),
    ).toHaveLength(1);
    const childGets = calls.filter((call) =>
      call.url.endsWith('/workspaces/get'),
    );
    expect(childGets.length).toBeGreaterThan(0);
    expect(
      childGets.every(
        (call) =>
          call.headers.get('x-crystal-resource-link') === 'creation-proof',
      ),
    ).toBe(true);
    const doc = await WorkspaceDoc.open({
      workspaceId: childId,
      cacheKey: hostedWorkspaceCacheKey(
        opened.runtime.links.capture({ kind: 'workspace', id: childId }),
      ),
      onFreshDocument: async () => 'await-authority',
    });
    expect(doc.isAwaitingAuthority()).toBe(false);
    expect(doc.getPages()).toHaveLength(1);
    await doc.destroy();
  } finally {
    await act(async () => {
      created.resolve(new Response(null, { status: 403 }));
      await created.promise;
    });
    const cacheKey = childId
      ? hostedWorkspaceCacheKey(
          opened.runtime.links.capture({ kind: 'workspace', id: childId }),
        )
      : undefined;
    mounted.unmount();
    if (childId) claimImportHandoff(childId, cacheKey);
  }
});

it('does not navigate from invitation acceptance after leaving during catalog invalidation', async () => {
  window.history.replaceState(null, '', '/invitations#token=first-token');
  const f = hostedFixture();
  const pending = deferredResult<void>();
  const invalidate = vi
    .spyOn(QueryClient.prototype, 'invalidateQueries')
    .mockImplementation(() => pending.promise);
  render(<ProductApp composition={f.composition} />);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Accept invitation' }),
  );
  await waitFor(() => expect(invalidate).toHaveBeenCalled());
  await userEvent.click(
    screen.getByRole('button', { name: 'Go to dashboard' }),
  );
  await screen.findByRole('heading', { name: 'Recents' });
  await act(async () => {
    pending.resolve();
    await pending.promise;
  });
  expect(window.location.pathname).toBe('/');
});
it.each(['newer personal selection', 'leave and return'] as const)(
  'does not navigate from an older team intent after %s',
  async (action) => {
    window.history.replaceState(null, '', '/drafts');
    const f = fixture();
    vi.mocked(f.fake.catalog.listTeams).mockResolvedValue([
      {
        ...f.fake.team,
        id: 'Beta' as TeamId,
        name: 'Beta',
        authority: 'local',
        description: null,
        avatar: null,
        role: null,
        contentAccess: null,
        capabilities: null,
      },
    ]);
    const pending = deferredResult<void>();
    vi.mocked(f.fake.catalog.setCurrentTeam).mockImplementation((id) =>
      id === 'Beta' ? pending.promise : Promise.resolve(),
    );
    render(<ProductApp composition={f.composition} />);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Switch team:/ }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Beta' }),
    );
    await waitFor(() =>
      expect(f.fake.catalog.setCurrentTeam).toHaveBeenCalledWith('Beta'),
    );
    if (action === 'newer personal selection') {
      await userEvent.click(screen.getByRole('button', { name: 'Drafts' }));
      await waitFor(() =>
        expect(f.fake.catalog.setCurrentTeam).toHaveBeenCalledWith(null),
      );
    } else {
      await userEvent.click(screen.getByRole('button', { name: 'Recents' }));
      await screen.findByRole('heading', { name: 'Recents' });
      await act(async () => {
        window.history.pushState(null, '', '/drafts');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    }
    await screen.findByRole('heading', { name: 'Drafts' });
    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    expect(window.location.pathname).toBe('/drafts');
  },
);

it('rejects stale navigation after each history operation and after the router leaves', async () => {
  window.history.replaceState(null, '', '/drafts');
  const { result, unmount } = renderHook(useNavigation, {
    wrapper: RouterProvider,
  });

  async function expectRetired(
    operation: string,
    move: () => void,
    pathname: string,
    destination?: 'drafts' | 'favorites',
  ) {
    const previous = result.current.captureNavigation();
    expect(previous.isCurrent(), operation).toBe(true);
    act(() => move());
    expect(previous.isCurrent(), operation).toBe(false);
    await waitFor(() => {
      expect(window.location.pathname, operation).toBe(pathname);
      if (destination)
        expect(result.current.route, operation).toEqual({
          screen: destination,
        });
    });
    const current = window.location.href;
    await act(async () =>
      previous({ screen: 'team', teamId: 'obsolete' as TeamId }),
    );
    expect(window.location.href, operation).toBe(current);
    if (destination)
      expect(result.current.route, operation).toEqual({ screen: destination });
  }

  await expectRetired(
    'push',
    () => result.current.navigate({ screen: 'favorites' }),
    '/favorites',
    'favorites',
  );
  await expectRetired('back', () => result.current.back(), '/drafts', 'drafts');
  await expectRetired(
    'forward',
    () => result.current.forward(),
    '/favorites',
    'favorites',
  );
  act(() => result.current.navigate({ screen: 'sign-in' }));
  await expectRetired(
    'resume',
    () => result.current.resumeAfterSignIn(),
    '/favorites',
    'favorites',
  );
  await expectRetired(
    'newer intent',
    () => {
      result.current.captureNavigation();
    },
    '/favorites',
    'favorites',
  );
  await expectRetired('unmount', unmount, '/favorites');
});
