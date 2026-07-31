import { StrictMode } from 'react';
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
import {
  useWorkspacePreviewRuntime,
} from '@/features/workspace-preview/context/WorkspacePreviewContext';
import type {
  WorkspacePreviewGenerator,
  WorkspacePreviewRenderer,
} from '@/features/workspace-preview/generation/types';

afterEach(cleanup);

describe('WorkspacePreviewProvider', () => {
  it('keeps the published StrictMode runtime live and destroys every owned renderer on real unmount', async () => {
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
    const catalog = { previews: repository } as WorkspaceCatalog;
    const renderers: WorkspacePreviewRenderer[] = [];
    const service = {
      createRenderer: vi.fn(() => {
        const renderer: WorkspacePreviewRenderer = {
          render: vi.fn(),
          destroy: vi.fn(async () => undefined),
        };
        renderers.push(renderer);
        return renderer;
      }),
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
      catalog,
      identity: {},
      queryOptions: service.queryOptions,
      mutationOptions: service.mutationOptions,
    } as unknown as WorkspaceCatalogContextValue;
    const queryClient = new QueryClient();
    let publishedGenerator: WorkspacePreviewGenerator | null = null;

    function RuntimeProbe({
      onRuntime,
    }: {
      onRuntime(runtime: WorkspacePreviewGenerator): void;
    }) {
      const runtime = useWorkspacePreviewRuntime();
      useMountEffect(() => onRuntime(runtime.generator));
      return <p>Preview runtime ready</p>;
    }

    const view = render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <WorkspaceCatalogContext value={catalogValue}>
            <WorkspacePreviewProvider service={service}>
              <RuntimeProbe
                onRuntime={(generator) => {
                  publishedGenerator = generator;
                }}
              />
            </WorkspacePreviewProvider>
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      </StrictMode>,
    );

    await screen.findByText('Preview runtime ready');
    expect(activeSubscriptions).toBe(1);
    const publishedRenderer = (
      publishedGenerator as unknown as {
        options: { renderer: WorkspacePreviewRenderer };
      }
    ).options.renderer;
    expect(publishedRenderer.destroy).not.toHaveBeenCalled();

    view.unmount();

    await waitFor(() => expect(activeSubscriptions).toBe(0));
    expect(renderers.length).toBeGreaterThan(0);
    for (const renderer of renderers) {
      expect(renderer.destroy).toHaveBeenCalledOnce();
    }
  });
});
