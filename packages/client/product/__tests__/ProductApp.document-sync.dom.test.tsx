import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { hostedWorkspaceCacheKey } from '@/features/workspace-catalog';
import { hostedCreatedWorkspaceFixture } from './features/workspace-catalog/_hostedCreatedWorkspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import { transferableAbortController } from 'node:util';
import './features/onboarding/_existingAccountRpc';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createDocumentSyncRuntime } from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
} from './features/workspace-catalog/_fakeCatalog';

/**
 * Document sync behind the editor route, composed by `ProductApp` itself with the REAL realtime
 * provider: the route must start the application-lifetime sync job for the document it opens.
 * Only the canvas is substituted: it needs WASM and a GL surface.
 */
vi.mock('@/features/editor/templates/primary', async () => {
  const { HomeRow } =
    await import('@/features/editor/templates/primary/projects-sidebar/HomeRow');
  const { SidebarContext } =
    await import('@/shared/app-shell/sidebar/SidebarContext');
  const { useNavigation } = await import('@/navigation/RouterProvider');
  return {
    PrimaryLayout: () => {
      const { navigate } = useNavigation();
      return (
        <header aria-label='Editor titlebar'>
          <SidebarContext value={{ id: 'sidebar', open: true }}>
            <HomeRow onClick={() => navigate({ screen: 'dashboard' })} />
          </SidebarContext>
        </header>
      );
    },
  };
});

vi.mock('@repo/ui-kit/feedback/Toaster', () => ({
  Toaster: () => null,
}));

// The route's context/lifecycle contract does not require a WASM/GL renderer.
vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));

beforeEach(() => {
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
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: RequestInfo | URL) => {
      const url = request instanceof Request ? request.url : String(request);
      if (url.endsWith('/rpc/sharing/inspect'))
        return Response.json({
          json: {
            access: {
              authorizationVersion: 'verified-resource-read',
              capabilities: { canView: true, canEdit: true },
            },
          },
        });
      return new Response(null, { status: 503 });
    }),
  );
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const hostedFixtures: ReturnType<typeof hostedCreatedWorkspaceFixture>[] = [];
afterEach(() => {
  hostedFixtures.splice(0).forEach((fixture) => fixture.destroy());
});

describe('ProductApp document sync on the editor route', () => {
  it('renders a newly created workspace while the probe is unresolved and retains the job across navigation', async () => {
    const user = userEvent.setup();
    const session = createBrowserAuthSession({
      baseUrl: 'https://server',
      fetch: async () =>
        Response.json({
          principal: {
            userId: 'account-a',
            sessionId: 'session-a',
            email: 'a@example.test',
            roles: ['user'],
          },
          csrfToken: 'proof',
          expiresAt: Date.now() + 3600_000,
          refreshAfter: Date.now() + 3500_000,
          providers: [],
        }),
    });
    await session.bootstrap();
    const fake = createFakeWorkspaceCatalog();
    const server = hostedCreatedWorkspaceFixture(session, {
      kind: 'project',
      teamId: fakeTeamId,
      projectId: fakeProjectId,
    });
    hostedFixtures.push(server);
    const created = await server.create(
      `created-${crypto.randomUUID()}`,
      fake.catalog,
    );
    await expect(
      server.runtime.api.sharing.inspect({
        resource: { kind: 'workspace', id: 'unknown-fixture-file' },
      }),
    ).rejects.toMatchObject({ status: 403 });
    const creation = server.requests.filter(
      (r) => new URL(r.url).pathname === '/rpc/catalog/workspaces/create',
    );
    expect(creation).toHaveLength(1);
    expect((await creation[0]!.json()).json).toMatchObject({
      id: created.id,
      location: { kind: 'project', projectId: fakeProjectId },
    });
    expect(server.runtime.scope.userId).toBe('account-a');
    expect(server.runtime.scope.sessionId).toBe('session-a');
    const capture = vi.spyOn(WorkspaceDoc.prototype, 'captureSnapshot');
    const probe = vi.fn(
      () => new Promise<{ status: 'existing' }>(() => undefined),
    );
    const createDocumentSync = vi.fn(() =>
      createDocumentSyncRuntime({
        session,
        probe,
        createCoordinator: () => ({
          hasPendingSeed: async () => false,
          hasPendingUpdate: async () => false,
          enqueueSeed: async () => undefined,
          enqueueUpdate: async () => undefined,
          resume: async () => undefined,
          stop: async () => undefined,
        }),
      }),
    );
    const local = createTestProductServices();
    window.history.replaceState(null, '', `/editor/${created.id}`);
    const view = render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            ...local,
            auth: { ...local.auth, session },
            createDocumentSync,
            workspaceCatalog: {
              ...local.workspaceCatalog,
              createWorkspaceCatalog: async () => fake.catalog,
            },
          },
        })}
      />,
    );
    expect(
      await screen.findByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    await waitFor(() => expect(probe).toHaveBeenCalledOnce());
    // The substituted canvas does not run useBootstrapWorkspace, which owns this handoff in production.
    claimImportHandoff(
      created.id,
      hostedWorkspaceCacheKey(
        server.runtime.links.capture({ kind: 'workspace', id: created.id }),
      ),
    );
    expect(capture).not.toHaveBeenCalled();
    await user.click(
      await screen.findByRole('button', { name: 'Go to dashboard' }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    await act(async () => {
      window.history.pushState(null, '', `/editor/${created.id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(
      await screen.findByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    expect(createDocumentSync).toHaveBeenCalledOnce();
    expect(probe).toHaveBeenCalledOnce();
    expect(screen.queryByText('Retry connection')).toBeNull();
    view.unmount();
    session.invalidate();
  });

  it('waits for the server before seeding a document this profile has never cached', async () => {
    const session = createBrowserAuthSession({
      baseUrl: 'https://server',
      fetch: async () =>
        Response.json({
          principal: {
            userId: 'account-a',
            sessionId: 'session-a',
            email: 'a@example.test',
            roles: ['user'],
          },
          csrfToken: 'proof',
          expiresAt: Date.now() + 3600_000,
          refreshAfter: Date.now() + 3500_000,
          providers: [],
        }),
    });
    await session.bootstrap();
    const capture = vi.spyOn(WorkspaceDoc.prototype, 'captureSnapshot');
    const probe = vi.fn(
      () => new Promise<{ status: 'existing' }>(() => undefined),
    );
    const local = createTestProductServices();
    const fake = createFakeWorkspaceCatalog();
    const server = hostedCreatedWorkspaceFixture(session, {
      kind: 'project',
      teamId: fakeTeamId,
      projectId: fakeProjectId,
    });
    hostedFixtures.push(server);
    const remoteId = `uncached-${crypto.randomUUID()}`;
    server.knownRemote(remoteId);
    window.history.replaceState(null, '', `/editor/${remoteId}`);
    const view = render(
      <ProductApp
        composition={createTestProductComposition({
          screens: {},
          services: {
            ...local,
            auth: { ...local.auth, session },
            createDocumentSync: () =>
              createDocumentSyncRuntime({
                session,
                probe,
                createCoordinator: () => ({
                  hasPendingSeed: async () => false,
                  hasPendingUpdate: async () => false,
                  enqueueSeed: async () => undefined,
                  enqueueUpdate: async () => undefined,
                  resume: async () => undefined,
                  stop: async () => undefined,
                }),
              }),
            workspaceCatalog: {
              ...local.workspaceCatalog,
              createWorkspaceCatalog: async () => fake.catalog,
            },
          },
        })}
      />,
    );
    await waitFor(() => expect(probe).toHaveBeenCalledOnce());
    expect(screen.getByRole('status', { name: 'Opening file' })).toBeTruthy();
    expect(
      screen.queryByRole('banner', { name: 'Editor titlebar' }),
    ).toBeNull();
    expect(capture).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Go to dashboard' }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(screen.queryByRole('status', { name: 'Opening file' })).toBeNull();
    view.unmount();
    session.invalidate();
  });
});
