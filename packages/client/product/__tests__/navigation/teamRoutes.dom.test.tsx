import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import {
  createFakeAuthServer,
  BASE_URL,
} from '../features/auth/_fakeAuthServer';
import '../features/onboarding/_existingAccountRpc';
import { StrictMode } from 'react';
import { transferableAbortController } from 'node:util';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import { useNavigation } from '@/navigation/RouterProvider';
import { useWorkspaceSummary } from '@/features/workspace-catalog';
import { signedInProductAuth } from '../features/auth/_testProductRuntime';
import { createFakeWorkspaceCatalog } from '../features/workspace-catalog/_fakeCatalog';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createHostedCatalogApi } from '@/features/workspace-catalog/hostedCatalogApi';
import { createResourceLinkContext } from '@/features/workspace-catalog/resourceLinkContext';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import type {
  WorkspaceId,
  TeamId,
  TeamSummary,
  ProjectId,
} from '@repo/workspace';

vi.mock('@/features/editor/core/workspace/WorkspaceRealtimeProvider', () => ({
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
}));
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
function Editor({ workspaceId }: { workspaceId: string }) {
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
  const local = createLocalProductServices();
  return {
    fake,
    composition: {
      screens: { editor: Editor },
      services: {
        ...local,
        auth,
        workspaceCatalog: {
          ...local.workspaceCatalog,
          createWorkspaceCatalog: async () => fake.catalog,
        },
      },
    },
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
    await screen.findByRole('heading', { name: 'Welcome to Crystal' }),
  ).toBeDefined();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Create an account' }));
  await user.click(
    screen.getByRole('button', { name: 'Already have an account? Sign in' }),
  );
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
function hostedFixture(auth = signedInProductAuth()) {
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
      services: {
        ...f.composition.services,
        workspaceCatalog: {
          ...f.composition.services.workspaceCatalog,
          getHostedRuntime: () => runtime,
        },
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
    screen
      .getByRole('button', { name: 'New workspace' })
      .hasAttribute('disabled'),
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
  await user.click(
    await screen.findByRole('button', { name: 'Create an account' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Already have an account? Sign in' }),
  );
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
    expect(
      JSON.parse(screen.getByLabelText('route').textContent!),
    ).toMatchObject({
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
  await screen.findByRole('option', { name: 'Beta' });
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Workspace context' }),
    'Beta',
  );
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
  expect(
    (
      screen.getByRole('combobox', {
        name: 'Workspace context',
      }) as HTMLSelectElement
    ).value,
  ).toBe('');
  expect(f.fake.catalog.setCurrentTeam).toHaveBeenCalledTimes(2);
});
it.each([
  ['/shared-with-me', 'Shared with me'],
  ['/favorites', 'Favorites'],
  ['/trash', 'Personal trash'],
])(
  'renders the authenticated personal entry %s without team membership',
  async (path, title) => {
    window.history.replaceState(null, '', path);
    const f = hostedFixture();
    render(<ProductApp composition={f.composition} />);
    await screen.findByRole('heading', { name: title });
    expect(f.fake.catalog.setCurrentTeam).not.toHaveBeenCalled();
    if (path === '/trash')
      await waitFor(() =>
        expect(f.calls.some((call) => call.url.endsWith('/trash/list'))).toBe(
          true,
        ),
      );
    else
      await waitFor(() =>
        expect(f.fake.catalog.listWorkspaces).toHaveBeenCalledWith({
          kind: path.slice(1),
          userId: f.fake.identity.userId,
        }),
      );
  },
);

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
    services: {
      ...f.composition.services,
      workspaceCatalog: {
        ...f.composition.services.workspaceCatalog,
        getHostedRuntime: () => ({ ...f.runtime, version: 1 as const }),
      },
    },
  };
  render(<ProductApp composition={composition} />);
  expect(
    await screen.findByRole('region', {
      name: 'Legacy project workspace collection',
    }),
  ).toBeDefined();
  expect(
    screen.getByRole('button', { name: 'Create Workspace' }),
  ).toBeDefined();
  expect(screen.getByRole('button', { name: 'Import .fig' })).toBeDefined();
  await userEvent.click(screen.getByRole('button', { name: 'New workspace' }));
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
