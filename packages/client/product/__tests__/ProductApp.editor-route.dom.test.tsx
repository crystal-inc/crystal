import { transferableAbortController } from 'node:util';
import {
  WorkspaceViewRevokedError,
  type WorkspaceRealtimeProviderProps,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { WorkspaceAccessDeniedError } from '@/features/editor/core/workspace/hydrateFromAuthority';
import './features/onboarding/_existingAccountRpc';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog, WorkspaceSummary } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from './features/workspace-catalog/_fakeCatalog';
import { signedInProductAuth } from './features/auth/_testProductRuntime';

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

// The editor always opens over the realtime document now, and opening it is a socket this test
// is not about: the route's own chrome contexts are. Passing the children straight through keeps
// the route synchronous, as the editor is once its document is open.
const editorAuthority = vi.hoisted(() => ({
  readAccess: undefined as WorkspaceRealtimeProviderProps['readAccess'],
  failure: undefined as Error | undefined,
}));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceRealtimeProvider',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceRealtimeProvider')
    >()),
    WorkspaceRealtimeProvider: (props: WorkspaceRealtimeProviderProps) => {
      editorAuthority.readAccess = props.readAccess;
      return editorAuthority.failure
        ? props.failed?.(editorAuthority.failure, () => undefined)
        : props.children;
    },
  }),
);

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
          auth: signedInProductAuth(),
          agent: localServices.agent,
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
  vi.unstubAllGlobals();
  editorAuthority.readAccess = undefined;
  editorAuthority.failure = undefined;
});

describe('ProductApp editor route composition', () => {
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
      screen.queryByRole('button', { name: /^Switch workspace:/ }),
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
      await screen.findByRole('banner', { name: 'Editor titlebar' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: 'Go to dashboard' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /^Switch workspace:/ }),
    ).toBeNull();
    expect(screen.queryByText('IndexedDB unavailable')).toBeNull();
  });
});

const legacyBootstrap = {
  capabilities: { catalog: 1, teamsEnabled: false },
  bootstrapIds: {
    userId: 'test-user',
    teamId: 'legacy-team',
    projectId: 'legacy-project',
    workspaceId: 'legacy-workspace',
  },
  teamAliases: [],
};
async function readEditorAccess(
  inspectStatus: number,
  bootstrap: () => Response,
) {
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
        return inspectStatus === 200
          ? Response.json({
              json: {
                access: {
                  authorizationVersion: 'live',
                  capabilities: { canView: true, canEdit: true },
                },
              },
            })
          : new Response(null, { status: inspectStatus });
      if (url.endsWith('/rpc/catalog/bootstrap')) return bootstrap();
      return new Response(null, { status: 503 });
    }),
  );
  renderEditorRoute(async () => {
    throw new Error('Catalog storage unavailable');
  });
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  return editorAuthority.readAccess!();
}
it('reads permitted V2 access independently of unavailable catalog storage/bootstrap', async () => {
  await expect(
    readEditorAccess(200, () => {
      throw new Error('unavailable');
    }),
  ).resolves.toMatchObject({
    authorizationVersion: 'live',
    capabilities: { canEdit: true },
  });
});
it('selects cap1 only from a decoded authenticated marker for the same account', async () => {
  await expect(
    readEditorAccess(404, () => Response.json(legacyBootstrap)),
  ).resolves.toEqual({ kind: 'legacy-realtime' });
});
it.each([401, 503])(
  'preserves bootstrap authentication/infrastructure failure %s instead of the earlier inspect404',
  async (status) => {
    await expect(
      readEditorAccess(404, () => new Response(null, { status })),
    ).rejects.toMatchObject({ status });
  },
);
it.each([
  {},
  { capabilities: { catalog: 1 } },
  {
    capabilities: { catalog: 2, teamsEnabled: false },
    userId: 'test-user',
    selectedTeamId: null,
  },
  {
    ...legacyBootstrap,
    bootstrapIds: { ...legacyBootstrap.bootstrapIds, userId: 'other-account' },
  },
])(
  'never upgrades missing/malformed/v2/other-account bootstrap to cap1 %#',
  async (bootstrap) => {
    await expect(
      readEditorAccess(404, () => Response.json(bootstrap)),
    ).rejects.toThrow();
  },
);
it('recognizes the registered sharing403 of an authenticated unmigrated cap1 deployment', async () => {
  await expect(
    readEditorAccess(403, () => Response.json(legacyBootstrap)),
  ).resolves.toEqual({ kind: 'legacy-realtime' });
});

it('keeps a registered sharing403 denied when authenticated bootstrap selects V2', async () => {
  await expect(
    readEditorAccess(403, () =>
      Response.json({
        capabilities: { catalog: 2, teamsEnabled: false },
        userId: 'test-user',
        selectedTeamId: null,
      }),
    ),
  ).rejects.toMatchObject({ status: 403 });
});

it.each([401, 503])(
  'never selects cap1 after an inspect authentication/infrastructure failure %s',
  async (status) => {
    await expect(
      readEditorAccess(status, () => Response.json(legacyBootstrap)),
    ).rejects.toMatchObject({ status });
  },
);

describe('ProductApp sanitized editor access failures', () => {
  it.each([
    [new WorkspaceViewRevokedError(), 'Access removed'],
    [new WorkspaceAccessDeniedError(), 'This file could not be opened'],
  ])(
    'presents %s without exposing private catalog names',
    async (failure, heading) => {
      editorAuthority.failure = failure;
      renderWithCatalog();
      expect(
        await screen.findByRole('heading', { name: heading }),
      ).toBeTruthy();
      expect(
        screen.queryByRole('banner', { name: 'Editor titlebar' }),
      ).toBeNull();
      expect(screen.queryByText('Landing page')).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Try opening again' }),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Back to home' })).toBeTruthy();
    },
  );
});
