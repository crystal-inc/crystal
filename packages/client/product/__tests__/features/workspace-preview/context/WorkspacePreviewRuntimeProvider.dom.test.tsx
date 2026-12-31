import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { StrictMode, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useMountEffect } from '@repo/shared/react';
import type {
  WorkspaceCatalog,
  WorkspaceId,
  WorkspacePreviewAsset,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspacePreviewService } from '@/composition';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
  type WorkspaceCatalogState,
} from '@/features/workspace-catalog';
import { WorkspacePreviewImage } from '@/features/workspace-dashboard/workspace-collection/workspace-card/WorkspacePreviewImage';
import { workspacePreviewRendererVersion } from '@/features/workspace-preview/config';
import { WorkspacePreviewRuntimeProvider } from '@/features/workspace-preview/context/WorkspacePreviewRuntimeProvider';
import {
  RequireWorkspacePreviewRuntime,
  useOptionalWorkspacePreviewRuntime,
  useWorkspacePreviewRuntime,
} from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import type {
  WorkspacePreviewGenerator,
  WorkspacePreviewRenderer,
} from '@/features/workspace-preview/generation/types';
import { useAppThemeStore } from '@/shared/stores/theme';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fixture(createRenderer: () => WorkspacePreviewRenderer | null) {
  let activeSubscriptions = 0;
  const source = { open: vi.fn() };
  const repository = {
    subscribe: vi.fn(() => {
      activeSubscriptions += 1;
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        activeSubscriptions -= 1;
      };
    }),
    markStale: vi.fn(
      async (input: {
        workspaceId: string;
        sourceRevision: string;
        firstPageId: string | null;
      }) => ({
        workspaceId: input.workspaceId,
        preset: 'workspace-card-v1',
        rendererVersion: '1',
        width: 960,
        height: 600,
        targetRevision: input.sourceRevision,
        renderedRevision: null,
        firstPageId: input.firstPageId,
        reference: null,
        status: 'stale',
        generatedAt: null,
        lastFailureAt: null,
        lease: null,
      }),
    ),
    beginGeneration: vi.fn(
      async (input: {
        workspaceId: string;
        sourceRevision: string;
        firstPageId: string | null;
        at: number;
        leaseMs: number;
      }) => ({
        id: 'lease-1',
        workspaceId: input.workspaceId,
        sourceRevision: input.sourceRevision,
        firstPageId: input.firstPageId,
        expiresAt: input.at + input.leaseMs,
      }),
    ),
    commitGeneration: vi.fn(async () => null),
    failGeneration: vi.fn(async () => null),
  } as unknown as WorkspacePreviewRepository;
  const service = {
    createRenderer: vi.fn(createRenderer),
    createSource: vi.fn(() => source),
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  } satisfies WorkspacePreviewService;
  const catalogValue = {
    catalog: { previews: repository } as WorkspaceCatalog,
    identity: {},
    queryOptions: service.queryOptions,
    mutationOptions: service.mutationOptions,
  } as unknown as WorkspaceCatalogContextValue;

  const readyState: WorkspaceCatalogState = {
    status: 'ready',
    value: catalogValue,
  };
  // One QueryClient for the whole fixture, so a rerender is an update rather
  // than a fresh provider tree.
  const queryClient = new QueryClient();
  const documents = createWorkspaceDocumentService({
    getDefaultOrigin: () => ({
      kind: 'local',
      libraryId: 'test-library',
      accountId: 'test-user',
    }),
  });
  const tree = (
    children: ReactNode,
    catalogState: WorkspaceCatalogState | null = readyState,
  ) => (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <WorkspaceCatalogContext value={catalogState}>
          <WorkspaceDocumentsProvider service={documents}>
            <WorkspacePreviewRuntimeProvider service={service}>
              {children}
            </WorkspacePreviewRuntimeProvider>
          </WorkspaceDocumentsProvider>
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    </StrictMode>
  );

  return {
    service,
    source,
    repository,
    subscriptions: () => activeSubscriptions,
    tree,
    renderTree: (
      children: ReactNode,
      catalogState: WorkspaceCatalogState | null = readyState,
    ) => render(tree(children, catalogState)),
  };
}

function RuntimeProbe({
  onRuntime,
}: {
  onRuntime(generator: WorkspacePreviewGenerator | null): void;
}) {
  const runtime = useWorkspacePreviewRuntime();
  useMountEffect(() => onRuntime(runtime.generator));
  return <p>Preview runtime ready</p>;
}

/** Renders regardless of the runtime, so it can witness what the provider lets
 *  through before one exists. */
function PassThroughProbe() {
  const runtime = useOptionalWorkspacePreviewRuntime();
  return <p>{runtime ? 'Runtime published' : 'No runtime'}</p>;
}

describe('WorkspacePreviewRuntimeProvider', () => {
  it('keeps the published StrictMode runtime live and destroys every owned renderer on real unmount', async () => {
    const renderers: WorkspacePreviewRenderer[] = [];
    const f = fixture(() => {
      const renderer: WorkspacePreviewRenderer = {
        render: vi.fn(),
        destroy: vi.fn(async () => undefined),
      };
      renderers.push(renderer);
      return renderer;
    });
    let publishedGenerator: WorkspacePreviewGenerator | null = null;

    const view = f.renderTree(
      <RequireWorkspacePreviewRuntime>
        <RuntimeProbe
          onRuntime={(generator) => {
            publishedGenerator = generator;
          }}
        />
      </RequireWorkspacePreviewRuntime>,
    );

    await screen.findByText('Preview runtime ready');
    // StrictMode runs setup twice; exactly one runtime may stay subscribed, and
    // the published one must still be usable rather than a torn-down leftover.
    expect(f.subscriptions()).toBe(1);
    await waitFor(() => expect(publishedGenerator).not.toBeNull());
    expect(renderers.at(-1)?.destroy).not.toHaveBeenCalled();

    view.unmount();

    await waitFor(() => expect(f.subscriptions()).toBe(0));
    expect(renderers.length).toBeGreaterThan(0);
    for (const renderer of renderers) {
      expect(renderer.destroy).toHaveBeenCalledOnce();
    }
  });

  it('publishes a runtime without a generator when the host cannot bake previews', async () => {
    const f = fixture(() => null);
    let publishedGenerator: WorkspacePreviewGenerator | null | undefined;

    f.renderTree(
      <RequireWorkspacePreviewRuntime>
        <RuntimeProbe
          onRuntime={(generator) => {
            publishedGenerator = generator;
          }}
        />
      </RequireWorkspacePreviewRuntime>,
    );

    await screen.findByText('Preview runtime ready');

    // Reading and displaying previews another host generated stays available,
    // so the repository subscription is still wired.
    await waitFor(() => expect(publishedGenerator).toBeNull());
    expect(f.subscriptions()).toBe(1);
    expect(f.service.createSource).not.toHaveBeenCalled();
  });

  it('shows a card its picture again after the runtime is replaced under the same account', async () => {
    const live = new Set<string>();
    let urls = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:preview-${++urls}`;
      live.add(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
      live.delete(url);
    });
    const f = fixture(() => null);
    Object.assign(f.repository, {
      getManifest: vi.fn(async () => ({
        workspaceId: 'workspace-1',
        preset: 'workspace-card-v1',
        rendererVersion: workspacePreviewRendererVersion(
          useAppThemeStore.getState().theme,
        ),
        width: 960,
        height: 600,
        targetRevision: 'revision-1',
        renderedRevision: 'revision-1',
        firstPageId: 'page-1',
        reference: 'preview-1',
        status: 'fresh',
        generatedAt: 1,
        lastFailureAt: null,
        lease: null,
      })),
      readAsset: vi.fn(async () => ({
        bytes: new Uint8Array([1]),
        mimeType: 'image/jpeg' as const,
      })),
    });
    const card = (
      <WorkspacePreviewImage workspaceId={'workspace-1' as WorkspaceId} />
    );
    const expectLivePicture = (view: { container: HTMLElement }) =>
      waitFor(() => {
        const src = view.container.querySelector('img')?.getAttribute('src');
        expect(live).toContain(src);
      });

    const first = f.renderTree(card);
    await expectLivePicture(first);
    first.unmount();
    await waitFor(() => expect(live.size).toBe(0));

    // The query cache outlives the runtime: moving from Home, whose address names no library, to
    // a screen that names one reopens the catalog and everything bound to it.
    await expectLivePicture(f.renderTree(card));
  });

  it('keeps its children running before and after the catalog arrives', async () => {
    const f = fixture(() => ({
      render: vi.fn(),
      destroy: vi.fn(async () => undefined),
    }));
    let mounts = 0;

    function MountCountingProbe() {
      useMountEffect(() => {
        mounts += 1;
      });
      return <PassThroughProbe />;
    }

    const view = f.renderTree(<MountCountingProbe />, null);
    expect(await screen.findByText('No runtime')).not.toBeNull();
    const mountsBeforeCatalog = mounts;
    expect(f.service.createRenderer).not.toHaveBeenCalled();
    expect(f.subscriptions()).toBe(0);

    const loading = { status: 'loading' } as const;
    const failure = { status: 'error', error: new Error('blocked') } as const;
    for (const state of [loading, failure, loading]) {
      view.rerender(f.tree(<MountCountingProbe />, state));
      expect(screen.getByText('No runtime')).not.toBeNull();
      expect(mounts).toBe(mountsBeforeCatalog);
      expect(f.service.createRenderer).not.toHaveBeenCalled();
      expect(f.subscriptions()).toBe(0);
    }

    view.rerender(f.tree(<MountCountingProbe />));

    expect(await screen.findByText('Runtime published')).not.toBeNull();
    // A catalog resolving is not a reason to tear down whatever is on screen.
    expect(mounts).toBe(mountsBeforeCatalog);
    expect(f.subscriptions()).toBe(1);
  });

  it('rejects queued repairs before renderer teardown releases the active repair', async () => {
    let rejectActive!: (error: Error) => void;
    let renderCount = 0;
    const renderer: WorkspacePreviewRenderer = {
      render: vi.fn((): Promise<WorkspacePreviewAsset> => {
        renderCount += 1;
        if (renderCount > 1) {
          return Promise.resolve({
            bytes: new Uint8Array([1]),
            mimeType: 'image/jpeg' as const,
          });
        }
        return new Promise((_, reject) => {
          rejectActive = reject;
        });
      }),
      destroy: vi.fn(async () => rejectActive(new Error('renderer closed'))),
    };
    const openedDocument = {
      isAwaitingAuthority: vi.fn(() => false),
      captureSnapshot: vi.fn(() => ({
        workspaceId: 'workspace-1',
        update: new Uint8Array(),
        revision: 'revision-1',
      })),
      getUserPages: vi.fn(() => [{ id: 'page-1', name: 'Page 1' }]),
      destroy: vi.fn(async () => undefined),
    };
    const setup = fixture(() => renderer);
    setup.source.open.mockImplementation(async (ref) => ({
      ref,
      doc: openedDocument,
      close: openedDocument.destroy,
    }));
    let generator: WorkspacePreviewGenerator | null = null;
    const view = setup.renderTree(
      <RequireWorkspacePreviewRuntime>
        <RuntimeProbe
          onRuntime={(value) => {
            generator = value;
          }}
        />
      </RequireWorkspacePreviewRuntime>,
    );
    await screen.findByText('Preview runtime ready');
    // The probe reports from a passive effect, which can run after the text shows.
    await waitFor(() => expect(generator).not.toBeNull());

    const active = generator!.repair('workspace-1' as never);
    const queued = generator!.repair('workspace-2' as never);
    const activeResult = active.then(
      () => 'resolved' as const,
      (error: unknown) => error,
    );
    const queuedResult = queued.then(
      () => 'resolved' as const,
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(renderer.render).toHaveBeenCalledOnce());

    view.unmount();

    await expect(queuedResult).resolves.toEqual(
      expect.objectContaining({ message: expect.stringContaining('closed') }),
    );
    await expect(activeResult).resolves.toEqual(
      expect.objectContaining({ message: 'renderer closed' }),
    );
    expect(setup.source.open).toHaveBeenCalledOnce();
    expect(openedDocument.destroy).toHaveBeenCalledOnce();
  });
});
