import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  WorkspaceId,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
  WorkspaceSummary,
} from '@repo/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WorkspacePreviewContext,
  type WorkspacePreviewContextValue,
} from '@/features/workspace-preview/context/WorkspacePreviewContext';
import { workspacePreviewQueryKeys } from '@/features/workspace-preview/queries/queryKeys';
import { WorkspacePreviewUrlRegistry } from '@/features/workspace-preview/storage/WorkspacePreviewUrlRegistry';
import { WorkspacePreview } from '@/features/workspace-dashboard/workspace-collection/workspace-card/WorkspacePreview';

const workspaceId = 'workspace-1' as WorkspaceId;
const observers: FakeIntersectionObserver[] = [];

class FakeIntersectionObserver {
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  constructor(readonly callback: IntersectionObserverCallback) {
    observers.push(this);
  }
}

function workspace(): WorkspaceSummary {
  return {
    id: workspaceId,
    name: 'Atlas',
    location: {
      kind: 'draft',
      teamId: 'team' as never,
      ownerId: 'user' as never,
    },
    sortKey: 'atlas',
    thumbnail: null,
    createdBy: 'user' as never,
    updatedBy: 'user' as never,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: null,
  };
}

function manifest(
  overrides: Partial<WorkspacePreviewManifest> = {},
): WorkspacePreviewManifest {
  return {
    workspaceId,
    preset: 'workspace-card-v1',
    rendererVersion: '1',
    width: 960,
    height: 600,
    targetRevision: 'revision',
    renderedRevision: 'revision',
    firstPageId: 'page-1',
    reference: 'preview-1',
    status: 'fresh',
    generatedAt: 1,
    lastFailureAt: null,
    lease: null,
    ...overrides,
  };
}

function renderPreview(repository: WorkspacePreviewRepository) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const generator = {
    markSnapshotStale: vi.fn(async () => undefined),
    generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
    repair: vi.fn(async () => undefined),
  };
  const value: WorkspacePreviewContextValue = {
    repository,
    generator,
    urlRegistry: new WorkspacePreviewUrlRegistry({
      createObjectUrl: vi.fn(() => 'blob:workspace-preview'),
      revokeObjectUrl: vi.fn(),
    }),
    queryOptions: { networkMode: 'always', staleTime: Infinity, refetchOnWindowFocus: false, retry: false },
    mutationOptions: { networkMode: 'always', retry: false },
  };
  const view = render(
    <QueryClientProvider client={queryClient}>
      <WorkspacePreviewContext value={value}>
        <WorkspacePreview workspace={workspace()} />
      </WorkspacePreviewContext>
    </QueryClientProvider>,
  );
  return { generator, queryClient, view };
}

function intersect(index = 0) {
  const observer = observers[index];
  if (!observer) throw new Error(`Missing observer ${index}`);
  observer.callback([{ isIntersecting: true } as IntersectionObserverEntry], observer as never);
}

afterEach(() => {
  cleanup();
  observers.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WorkspacePreview', () => {
  it('loads a valid preview only after its card becomes visible and retains it while stale', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    let current = manifest();
    const repository = {
      getManifest: vi.fn(async () => current),
      readAsset: vi.fn(async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/png' as const })),
    } as unknown as WorkspacePreviewRepository;
    const { generator, queryClient, view } = renderPreview(repository);

    expect(repository.getManifest).not.toHaveBeenCalled();
    intersect();
    await waitFor(() =>
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(
        'blob:workspace-preview',
      ),
    );
    expect(generator.repair).not.toHaveBeenCalled();

    current = manifest({ status: 'stale' });
    await queryClient.invalidateQueries({ queryKey: workspacePreviewQueryKeys.detail(workspaceId) });
    await waitFor(() => expect(repository.getManifest).toHaveBeenCalledTimes(2));
    expect(view.container.querySelector('img')?.getAttribute('src')).toBe('blob:workspace-preview');
  });

  it('repairs a missing visible preview and treats an image decode error as view-only fallback', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const repository = {
      getManifest: vi.fn(async () => null),
      readAsset: vi.fn(),
    } as unknown as WorkspacePreviewRepository;
    const { generator, queryClient, view } = renderPreview(repository);

    intersect();
    await waitFor(() => expect(generator.repair).toHaveBeenCalledWith(workspaceId));
    expect(screen.getByText('A')).toBeTruthy();

    const durableView = {
      src: 'blob:workspace-preview',
      hasPreview: true,
      needsRepair: false,
      status: 'fresh' as const,
    };
    queryClient.setQueryData(workspacePreviewQueryKeys.detail(workspaceId), durableView);
    await waitFor(() => expect(view.container.querySelector('img')).not.toBeNull());
    const image = view.container.querySelector('img');
    if (!image) throw new Error('Expected a durable preview image');
    fireEvent.error(image);

    expect(view.container.querySelector('img')).toBeNull();
    expect(screen.getByText('A')).toBeTruthy();
    expect(queryClient.getQueryData(workspacePreviewQueryKeys.detail(workspaceId))).toBe(durableView);
  });
});
