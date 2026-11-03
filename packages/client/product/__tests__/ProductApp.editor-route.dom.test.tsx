import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { transferableAbortController } from 'node:util';
import { useState } from 'react';
import {
  WorkspaceViewRevokedError,
  type WorkspaceRealtimeProviderProps,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import {
  WorkspaceAccessDeniedError,
  WorkspaceUpdateRejectedError,
} from '@/features/editor/core/workspace/hydrateFromAuthority';
import './features/onboarding/_existingAccountRpc';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalog, WorkspaceSummary } from '@repo/workspace';
import type { ResourceCatalogEvent } from '@repo/api-contracts';
import { ProductApp } from '@/ProductApp';
import type { ProductScreens } from '@/composition';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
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
  subscribeAccessChanges:
    undefined as WorkspaceRealtimeProviderProps['subscribeAccessChanges'],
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
      editorAuthority.subscribeAccessChanges = props.subscribeAccessChanges;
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
  screens: ProductScreens = {},
) {
  window.history.replaceState(null, '', `/editor/${workspaceId}`);
  const localServices = createTestProductServices();

  return render(
    <ProductApp
      composition={createTestProductComposition({
        screens,
        services: {
          auth: signedInProductAuth(),
          agent: localServices.agent,
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      })}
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
  editorAuthority.subscribeAccessChanges = undefined;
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

  it('keeps the standard failure screen and dashboard exit after an unexpected editor exception', async () => {
    const user = userEvent.setup();
    const error = new Error(
      'Unexpected editor failure with private document details',
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = createFakeWorkspaceCatalog();
    renderEditorRoute(async () => fake.catalog, {
      editor: () => {
        throw error;
      },
    });

    expect(await screen.findByText('Canvas unavailable')).toBeTruthy();
    expect(screen.queryByText(error.message)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    await waitFor(() =>
      expect(screen.queryByText('Canvas unavailable')).toBeNull(),
    );
  });

  it('keeps the exit available when an already open editor fails on a later render', async () => {
    const user = userEvent.setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fake = createFakeWorkspaceCatalog();
    function Editor() {
      const [failed, setFailed] = useState(false);
      if (failed) throw new Error('Unexpected failure after opening');
      return <button onClick={() => setFailed(true)}>Change selection</button>;
    }
    renderEditorRoute(async () => fake.catalog, { editor: Editor });

    await user.click(
      await screen.findByRole('button', { name: 'Change selection' }),
    );
    expect(await screen.findByText('Canvas unavailable')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('places the square Home control directly after the traffic lights', async () => {
    renderWithCatalog();

    // The editor's own Home, not the loading surface's that precedes it.
    const titlebar = await screen.findByRole('banner', {
      name: 'Editor titlebar',
    });
    const home = within(titlebar).getByRole('button', {
      name: 'Go to dashboard',
    });
    const cluster = home.parentElement;
    const icon = home.querySelector('svg');

    // The host can hide the traffic lights, so the reserve stays a CSS variable.
    expect(cluster?.style.marginLeft).toBe(
      'calc(12px + var(--window-controls-reserve, 77px))',
    );
    expect(cluster?.classList.contains('h-full')).toBe(true);
    expect(cluster?.classList.contains('pt-[6px]')).toBe(false);
    expect(home.classList.contains('size-[30px]')).toBe(true);
    expect(home.classList.contains('px-3')).toBe(false);
    expect(home.classList.contains('min-w-0')).toBe(false);
    expect(icon?.getAttribute('width')).toBe('16');
    expect(icon?.getAttribute('height')).toBe('16');
    expect(screen.queryByRole('button', { name: /^Switch team:/ })).toBeNull();
    expect(screen.queryByText('Landing page')).toBeNull();
  });

  it('returns to the dashboard from the Home control', async () => {
    const user = userEvent.setup();
    renderWithCatalog();

    const titlebar = await screen.findByRole('banner', {
      name: 'Editor titlebar',
    });
    await user.click(
      within(titlebar).getByRole('button', { name: 'Go to dashboard' }),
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
    expect(screen.queryByRole('button', { name: /^Switch team:/ })).toBeNull();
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
      expect(
        screen.getByRole('button', { name: 'Go to dashboard' }),
      ).toBeTruthy();
    },
  );

  it('presents refused local changes as out of sync rather than an access screen', async () => {
    editorAuthority.failure = new WorkspaceUpdateRejectedError();
    renderWithCatalog();
    expect(
      await screen.findByText(
        "Your recent changes to this file couldn't be saved",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'This file could not be opened' }),
    ).toBeNull();
    expect(screen.queryByText(/you may need permission/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry sync' })).toBeTruthy();
  });
});

it('routes actual catalog stream authority events globally while metadata advances the reconnect cursor', async () => {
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
  const feeds: {
    request: Request;
    sinceSeq: number;
    controller: ReadableStreamDefaultController<Uint8Array>;
    close(): void;
  }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname !== '/rpc/catalog/events')
        return new Response(null, { status: 503 });
      const body = await request.clone().json();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            let closed = false;
            const close = () => {
              if (closed) return;
              closed = true;
              controller.close();
            };
            feeds.push({
              request,
              sinceSeq: body.json.sinceSeq,
              controller,
              close,
            });
            request.signal.addEventListener('abort', close, { once: true });
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }),
  );
  const view = renderWithCatalog();
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  const refresh = vi.fn();
  const unsubscribe = editorAuthority.subscribeAccessChanges!(refresh);
  const send = (index: number, event: ResourceCatalogEvent) =>
    feeds[index]!.controller.enqueue(
      new TextEncoder().encode(
        `event: message\ndata: ${JSON.stringify({ json: event })}\n\n`,
      ),
    );
  try {
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(refresh).toHaveBeenNthCalledWith(1, 'reconnect');
    expect(feeds[0]?.sinceSeq).toBe(0);
    await act(async () => {
      send(0, {
        seq: 11,
        kind: 'changed',
        resource: { kind: 'workspace', id: workspaceId },
      });
      send(0, {
        seq: 12,
        kind: 'changed',
        resource: { kind: 'project', id: 'ancestor-project' },
      });
      feeds[0]!.close();
    });
    await waitFor(() => expect(feeds).toHaveLength(2), { timeout: 3000 });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(refresh).toHaveBeenNthCalledWith(2, 'reconnect');
    // Both metadata events were consumed, but only stream establishment refreshed access.
    expect(feeds[1]?.sinceSeq).toBe(12);
    for (const [event, count] of [
      [
        {
          seq: 13,
          kind: 'access-changed',
          resource: { kind: 'project', id: 'ancestor-project' },
        },
        3,
      ],
      [
        {
          seq: 14,
          kind: 'removed',
          resource: { kind: 'team', id: 'ancestor-team' },
        },
        4,
      ],
      [{ seq: 15, kind: 'resync-required' }, 5],
    ] satisfies readonly (readonly [ResourceCatalogEvent, number])[]) {
      await act(async () => send(1, event));
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(count));
      expect(refresh).toHaveBeenNthCalledWith(count);
    }
  } finally {
    unsubscribe();
  }
  expect(feeds[1]?.request.signal.aborted).toBe(true);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });
  expect(feeds).toHaveLength(2);
  expect(refresh).toHaveBeenCalledTimes(5);
  view.unmount();
});
