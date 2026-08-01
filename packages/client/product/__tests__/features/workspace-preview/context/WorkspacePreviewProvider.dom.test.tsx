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
} from '@/features/workspace-catalog';
import { WorkspacePreviewProvider } from '@/features/workspace-preview/context/WorkspacePreviewProvider';
import { useWorkspacePreviewRuntime } from '@/features/workspace-preview/context/WorkspacePreviewContext';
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

  return {
    service,
    subscriptions: () => activeSubscriptions,
    renderTree: (children: ReactNode) =>
      render(
        <StrictMode>
          <QueryClientProvider client={new QueryClient()}>
            <WorkspaceCatalogContext value={catalogValue}>
              <WorkspacePreviewProvider service={service}>
                {children}
              </WorkspacePreviewProvider>
            </WorkspaceCatalogContext>
          </QueryClientProvider>
        </StrictMode>,
      ),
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
      <RuntimeProbe
        onRuntime={(generator) => {
          publishedGenerator = generator;
        }}
      />,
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
      <RuntimeProbe
        onRuntime={(generator) => {
          publishedGenerator = generator;
        }}
      />,
    );

    await screen.findByText('Preview runtime ready');

    // Reading and displaying previews another host generated stays available,
    // so the repository subscription is still wired.
    expect(publishedGenerator).toBeNull();
    expect(f.subscriptions()).toBe(1);
    expect(f.service.createSource).not.toHaveBeenCalled();
  });
});
