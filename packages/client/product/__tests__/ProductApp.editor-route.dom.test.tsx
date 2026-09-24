import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WorkspaceDoc,
  type WorkspaceCatalog,
  type WorkspaceSummary,
} from '@repo/workspace';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createWorkspace } from '@/features/workspace-catalog';
import { createDocumentSyncRuntime } from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from './features/workspace-catalog/_fakeCatalog';

/**
 * The editor route, composed by `ProductApp` itself.
 *
 * Every provider here comes from the real application composition — that is the
 * whole point. A top-bar test that mounts its own catalog provider passes
 * exactly when production fails, because production is where the provider might
 * not be. Only the canvas is substituted: it needs WASM and a GL surface, and
 * it is not what decides which contexts the route publishes.
 */
vi.mock('@/features/editor/templates/primary', async () => {
  const { TopBarWorkspace } =
    await import('@/features/editor/templates/primary/TopBarWorkspace');
  return {
    PrimaryLayout: () => (
      <header aria-label='Editor titlebar'>
        <TopBarWorkspace panelCloseVisible={false} />
      </header>
    ),
  };
});

vi.mock('@repo/ui-kit/feedback/Toaster', () => ({
  Toaster: () => null,
}));

// The route's context/lifecycle contract does not require a WASM/GL renderer.
vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));

const workspaceId = 'workspace-1';

function summary(name: string): WorkspaceSummary {
  return {
    id: workspaceId as WorkspaceSummary['id'],
    name,
    location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
    sortKey: 'a',
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: 2,
  };
}

function renderEditorRoute(
  createWorkspaceCatalog: () => Promise<WorkspaceCatalog>,
) {
  window.history.replaceState(null, '', `/editor/${workspaceId}`);
  const localServices = createLocalProductServices();

  return render(
    <ProductApp
      composition={{
        screens: {},
        services: {
          conversations: localServices.conversations,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}

function renderWithCatalog() {
  const fake = createFakeWorkspaceCatalog();
  vi.mocked(fake.catalog.listWorkspaces).mockResolvedValue([
    summary('Landing page'),
  ]);
  return { ...renderEditorRoute(async () => fake.catalog), ...fake };
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('ProductApp editor route composition', () => {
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
    const created = await createWorkspace({
      catalog: fake.catalog,
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      generateId: () => `created-${crypto.randomUUID()}`,
    });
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
    const local = createLocalProductServices();
    window.history.replaceState(null, '', `/editor/${created.id}`);
    const view = render(
      <ProductApp
        composition={{
          screens: {},
          services: {
            ...local,
            auth: { session },
            createDocumentSync,
            workspaceCatalog: {
              ...local.workspaceCatalog,
              createWorkspaceCatalog: async () => fake.catalog,
            },
          },
        }}
      />,
    );
    expect(
      await screen.findByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    await waitFor(() => expect(probe).toHaveBeenCalledOnce());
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
    const local = createLocalProductServices();
    const fake = createFakeWorkspaceCatalog();
    window.history.replaceState(
      null,
      '',
      `/editor/uncached-${crypto.randomUUID()}`,
    );
    const view = render(
      <ProductApp
        composition={{
          screens: {},
          services: {
            ...local,
            auth: { session },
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
        }}
      />,
    );
    await waitFor(() => expect(probe).toHaveBeenCalledOnce());
    expect(screen.getByText('Opening workspace…')).toBeTruthy();
    expect(
      screen.queryByRole('banner', { name: 'Editor titlebar' }),
    ).toBeNull();
    expect(capture).not.toHaveBeenCalled();
    view.unmount();
    session.invalidate();
  });

  it('mounts the editor with every context its own chrome consumes', async () => {
    renderWithCatalog();

    // Rendering at all is the assertion: a context the route fails to publish
    // throws out of the consuming hook and takes the whole route down.
    expect(
      await screen.findByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: 'Go to dashboard' }),
    ).toBeTruthy();
  });

  it('places the square Home control directly after the traffic lights', async () => {
    renderWithCatalog();

    const home = await screen.findByRole('button', {
      name: 'Go to dashboard',
    });
    const cluster = home.parentElement;
    const icon = home.querySelector('svg');

    expect(cluster?.style.marginLeft).toBe('89px');
    expect(cluster?.classList.contains('h-full')).toBe(true);
    expect(cluster?.classList.contains('pt-[6px]')).toBe(false);
    expect(home.classList.contains('size-[30px]')).toBe(true);
    expect(home.classList.contains('px-3')).toBe(false);
    expect(home.classList.contains('min-w-0')).toBe(false);
    expect(icon?.getAttribute('width')).toBe('16');
    expect(icon?.getAttribute('height')).toBe('16');
    expect(
      screen.queryByRole('button', { name: 'Switch workspace' }),
    ).toBeNull();
    expect(screen.queryByText('Landing page')).toBeNull();
  });

  it('returns to the dashboard from the Home control', async () => {
    const user = userEvent.setup();
    renderWithCatalog();

    await user.click(
      await screen.findByRole('button', { name: 'Go to dashboard' }),
    );

    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('gives the editor route a preview runtime to bake through', async () => {
    const { catalog } = renderWithCatalog();

    // The preview scheduler is driven by an OPEN document, so the runtime has
    // to exist on this route and not only on the dashboard that displays what
    // it produced.
    await waitFor(() => expect(catalog.previews.subscribe).toHaveBeenCalled());
  });

  it('keeps the editor open when the catalog cannot be opened at all', async () => {
    renderEditorRoute(async () => {
      throw new Error('IndexedDB unavailable');
    });

    // The Home control does not depend on the catalog, so the route remains
    // navigable even when workspace metadata cannot be opened.
    expect(
      screen.getByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: 'Go to dashboard' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Switch workspace' }),
    ).toBeNull();
    expect(screen.queryByText('IndexedDB unavailable')).toBeNull();
  });
});
