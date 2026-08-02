import { StrictMode, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceCatalog, WorkspacePreviewRepository } from '@repo/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspacePreviewService } from '@/composition';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
  type WorkspaceCatalogState,
} from '@/features/workspace-catalog';
import { WorkspacePreviewProvider } from '@/features/workspace-preview/context/WorkspacePreviewProvider';
import { RequireWorkspacePreviewRuntime } from '@/features/workspace-preview/context/RequireWorkspacePreviewRuntime';
import {
  useOptionalWorkspacePreviewRuntime,
  useWorkspacePreviewRuntime,
} from '@/features/workspace-preview/context/WorkspacePreviewContext';
import type {
  WorkspacePreviewGenerator,
  WorkspacePreviewRenderer,
} from '@/features/workspace-preview/generation/types';

afterEach(cleanup);

function fixture(createRenderer: () => WorkspacePreviewRenderer | null) {
  let activeSubscriptions = 0;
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
  } as unknown as WorkspacePreviewRepository;
  const service = {
    createRenderer: vi.fn(createRenderer),
    createSource: vi.fn(() => ({ open: vi.fn() })),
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
  const tree = (
    children: ReactNode,
    catalogState: WorkspaceCatalogState | null = readyState,
  ) => (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <WorkspaceCatalogContext value={catalogState}>
          <WorkspacePreviewProvider service={service}>
            {children}
          </WorkspacePreviewProvider>
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    </StrictMode>
  );

  return {
    service,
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

describe('WorkspacePreviewProvider', () => {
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
    expect(publishedGenerator).not.toBeNull();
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
    expect(publishedGenerator).toBeNull();
    expect(f.subscriptions()).toBe(1);
    expect(f.service.createSource).not.toHaveBeenCalled();
  });

  // The provider sits above the router, so withholding children would blank
  // every route — the editor included — for as long as the catalog takes to
  // open, and forever when it never does.
  it.each([
    { label: 'no catalog provider', state: null },
    { label: 'a catalog still opening', state: { status: 'loading' } as const },
    {
      label: 'a catalog that failed to open',
      state: { status: 'error', error: new Error('blocked') } as const,
    },
  ])('renders its children through $label', async ({ state }) => {
    const f = fixture(() => ({
      render: vi.fn(),
      destroy: vi.fn(async () => undefined),
    }));

    f.renderTree(<PassThroughProbe />, state);

    expect(await screen.findByText('No runtime')).not.toBeNull();
    expect(f.service.createRenderer).not.toHaveBeenCalled();
    expect(f.subscriptions()).toBe(0);
  });

  it('publishes the runtime once a catalog arrives, without remounting children', async () => {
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

    const view = f.renderTree(<MountCountingProbe />, { status: 'loading' });
    expect(await screen.findByText('No runtime')).not.toBeNull();
    const mountsBeforeCatalog = mounts;

    view.rerender(f.tree(<MountCountingProbe />));

    expect(await screen.findByText('Runtime published')).not.toBeNull();
    // A catalog resolving is not a reason to tear down whatever is on screen.
    expect(mounts).toBe(mountsBeforeCatalog);
    expect(f.subscriptions()).toBe(1);
  });
});
