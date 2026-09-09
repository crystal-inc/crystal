import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp, ProductCompositionError } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/_fakeCatalog';
import { testProductRuntimeServices } from './features/auth/_testProductRuntime';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

vi.mock('@repo/ui-kit/feedback/Toaster', () => ({
  Toaster: () => <div data-testid='product-toaster' />,
}));

function renderProduct(path: string) {
  window.history.replaceState(null, '', path);
  const { catalog } = createFakeWorkspaceCatalog();
  const localServices = createLocalProductServices();

  const view = render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          ...testProductRuntimeServices,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
  return { ...view, catalog };
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
});

describe('ProductApp dashboard routing', () => {
  it('fails closed before mounting product services when the production design runtime is absent', () => {
    const localServices = createLocalProductServices();

    expect(() =>
      render(
        <ProductApp composition={{ screens: {}, services: localServices }} />,
      ),
    ).toThrow(ProductCompositionError);
  });

  it('withholds every product service behind the authenticated root boundary', async () => {
    const localServices = createLocalProductServices();
    const createWorkspaceCatalog = vi.fn(localServices.workspaceCatalog.createWorkspaceCatalog);
    const bootstrap = vi.fn(async () => undefined);
    const unauthenticated = Object.freeze({ status: 'unauthenticated' as const });

    render(
      <ProductApp
        composition={{
          screens: {},
          services: {
            ...localServices,
            ...testProductRuntimeServices,
            auth: {
              signInHref:
                'https://api.crystal.test/auth/oidc/company/start',
              session: {
                getSnapshot: () => unauthenticated,
                getProviders: () => [],
                subscribe: () => () => undefined,
                bootstrap,
                refresh: async () => undefined,
                signOut: async () => undefined,
                requireCsrfToken: () => {
                  throw new Error('AUTH_SESSION_NOT_READY');
                },
                requireRealtimeProtocols: () => {
                  throw new Error('AUTH_SESSION_NOT_READY');
                },
                invalidate: () => undefined,
              },
            },
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog,
            },
          },
        }}
      />,
    );

    expect(
      await screen.findByRole('heading', { name: 'Sign in to Crystal' }),
    ).toBeTruthy();
    expect(bootstrap).toHaveBeenCalledOnce();
    expect(createWorkspaceCatalog).not.toHaveBeenCalled();
  });

  it('mounts the mandatory preview runtime for the ready catalog', async () => {
    const { catalog } = renderProduct('/');

    await waitFor(() =>
      expect(catalog.previews.subscribe).toHaveBeenCalledOnce(),
    );
  });

  it.each([
    ['/', 'Agent'],
    ['/recent', 'Recent'],
    ['/drafts', 'Drafts'],
    ['/projects', 'All projects'],
    ['/projects/project-1', 'Project'],
  ])(
    'renders %s through the workspace dashboard shell',
    async (path, title) => {
      renderProduct(path);

      expect(
        await screen.findByRole('region', { name: 'Workspace dashboard' }),
      ).toBeTruthy();
      expect(
        screen.getByRole('heading', { level: 1, name: title }),
      ).toBeTruthy();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      // The right track is a reserved surface that starts collapsed on every
      // dashboard route and carries no feature yet, so only the control that
      // opens it is reachable up front.
      expect(
        screen.queryByRole('complementary', { name: 'Side panel' }),
      ).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Show side panel' }),
      ).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: /zoom|view options/i }),
      ).toBeNull();
      expect(editorScreen).not.toHaveBeenCalled();
    },
  );

  it('uses Agent as the default route', async () => {
    renderProduct('/');

    expect(
      await screen.findByRole('region', { name: 'Start a chat' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Agent' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(editorScreen).not.toHaveBeenCalled();
  });

  it('preserves the injected editor screen outside dashboard routes', async () => {
    renderProduct('/editor/workspace-1');

    expect(
      await screen.findByRole('heading', { name: 'Editor workspace-1' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Workspace dashboard' }),
    ).toBeNull();
    expect(editorScreen).toHaveBeenCalledWith(
      { workspaceId: 'workspace-1' },
      undefined,
    );
  });

  it.each(['/', '/editor/workspace-1'])(
    'mounts one product-wide toast host for %s',
    async (path) => {
      renderProduct(path);

      expect(await screen.findAllByTestId('product-toaster')).toHaveLength(1);
    },
  );

  it('keeps native dragging in first-bar chrome and out of the work-surface track', async () => {
    const user = userEvent.setup();
    renderProduct('/');

    const left = await screen.findByRole('complementary', {
      name: 'Workspace navigation',
    });
    const titlebar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });
    // The right track starts collapsed, so open it through its real control
    // before asserting what it may and may not carry.
    await user.click(screen.getByRole('button', { name: 'Show side panel' }));
    const right = screen.getByRole('complementary', { name: 'Side panel' });

    expect(left.querySelector('[data-tauri-drag-region]')).not.toBeNull();
    expect(titlebar.querySelector('[data-tauri-drag-region]')).not.toBeNull();
    expect(right.querySelector('[data-tauri-drag-region]')).toBeNull();
  });
});
