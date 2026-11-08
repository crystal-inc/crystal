import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react';
import type {
  WorkspaceId,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
  WorkspaceSummary,
} from '@repo/workspace';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WorkspacePreviewRuntimeContext,
  type WorkspacePreviewView,
  type WorkspacePreviewRuntime,
} from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import { workspacePreviewQueryKeys } from '@/features/workspace-preview/queries/queryKeys';
import { WorkspacePreviewUrlRegistry } from '@/features/workspace-preview/storage/WorkspacePreviewUrlRegistry';
import { WorkspacePreview } from '@/features/workspace-dashboard/workspace-collection/workspace-card/WorkspacePreview';
import { CollectionLoading } from '@/features/workspace-dashboard/workspace-collection/CollectionLoading';
import { useAppThemeStore } from '@/shared/stores/theme';

const workspaceId = 'workspace-1' as WorkspaceId;
const observers: FakeIntersectionObserver[] = [];
let nextObjectUrl = 1;

class FakeIntersectionObserver {
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    observers.push(this);
  }
}

function workspace(): WorkspaceSummary {
  return {
    id: workspaceId,
    name: 'Atlas',
    location: {
      kind: 'project',
      teamId: 'team' as never,
      projectId: 'project' as never,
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
    rendererVersion: '8:dark',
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

function renderPreview(
  repository: WorkspacePreviewRepository,
  cachedPreview?: WorkspacePreviewView,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  if (cachedPreview) {
    queryClient.setQueryData(
      workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
      cachedPreview,
    );
  }
  const generator = {
    markSnapshotStale: vi.fn(async () => undefined),
    generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
    // Keep repair in flight so preview rendering assertions are isolated from
    // the mutation's eventual onSettled invalidation/refetch.
    repair: vi.fn(() => new Promise<void>(() => undefined)),
    close: vi.fn(async () => undefined),
  };
  const value: WorkspacePreviewRuntime = {
    repository,
    generator,
    urlRegistry: new WorkspacePreviewUrlRegistry({
      createObjectUrl: vi.fn(() => `blob:workspace-preview-${nextObjectUrl++}`),
      revokeObjectUrl: vi.fn(),
    }),
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
  const view = render(
    <QueryClientProvider client={queryClient}>
      <WorkspacePreviewRuntimeContext value={{ status: 'ready', value }}>
        <WorkspacePreview workspace={workspace()} />
      </WorkspacePreviewRuntimeContext>
    </QueryClientProvider>,
  );
  return { generator, queryClient, view };
}

function intersect(index = 0) {
  const observer = observers[index];
  if (!observer) throw new Error(`Missing observer ${index}`);
  observer.callback(
    [{ isIntersecting: true } as IntersectionObserverEntry],
    observer as never,
  );
}

afterEach(() => {
  cleanup();
  useAppThemeStore.getState().setTheme('dark');
  observers.length = 0;
  nextObjectUrl = 1;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WorkspacePreview', () => {
  it.each([
    ['light', 'rgb(255, 255, 255)'],
    ['dark', 'rgb(42, 42, 42)'],
  ] as const)(
    'uses the %s preview background while loading',
    (theme, background) => {
      useAppThemeStore.getState().setTheme(theme);
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      const repository = {
        getManifest: vi.fn(async () => null),
        readAsset: vi.fn(),
      } as unknown as WorkspacePreviewRepository;
      const { view } = renderPreview(repository);
      expect(view.container.querySelector('div')?.style.backgroundColor).toBe(
        background,
      );
      const loading = render(<CollectionLoading name='Recents' />);
      const placeholders =
        loading.container.querySelectorAll<HTMLElement>('[style]');
      expect(placeholders).toHaveLength(4);
      for (const placeholder of placeholders) {
        expect(placeholder.style.backgroundColor).toBe(background);
      }
    },
  );

  it('requests a new bake on each theme change while the card is visible', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const repository = {
      getManifest: vi.fn(async () => null),
      readAsset: vi.fn(),
    } as unknown as WorkspacePreviewRepository;
    const { generator } = renderPreview(repository);

    intersect();
    await waitFor(() => expect(generator.repair).toHaveBeenCalledTimes(1));
    act(() => useAppThemeStore.getState().setTheme('light'));
    intersect(1);
    await waitFor(() => expect(generator.repair).toHaveBeenCalledTimes(2));
    act(() => useAppThemeStore.getState().setTheme('dark'));
    intersect(2);
    await waitFor(() => expect(generator.repair).toHaveBeenCalledTimes(3));
  });

  it('loads a valid preview only after its card becomes visible, retains it while stale, generating, and failed, and swaps after a committed source changes', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    let current = manifest();
    const repository = {
      getManifest: vi.fn(async () => current),
      readAsset: vi.fn(async () => ({
        bytes: new Uint8Array([1]),
        mimeType: 'image/jpeg' as const,
      })),
    } as unknown as WorkspacePreviewRepository;
    const { generator, queryClient, view } = renderPreview(repository);

    expect(repository.getManifest).not.toHaveBeenCalled();
    intersect();
    await waitFor(() =>
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(
        'blob:workspace-preview-1',
      ),
    );
    expect(generator.repair).not.toHaveBeenCalled();

    for (const [index, status] of (
      ['stale', 'generating', 'failed'] as const
    ).entries()) {
      current = manifest({ status });
      await queryClient.invalidateQueries({
        queryKey: workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
      });
      await waitFor(() =>
        expect(repository.getManifest).toHaveBeenCalledTimes(index + 2),
      );
      await waitFor(() =>
        expect(view.container.querySelector('img')?.getAttribute('src')).toBe(
          'blob:workspace-preview-1',
        ),
      );
    }

    current = manifest({ reference: 'preview-2', status: 'fresh' });
    await queryClient.invalidateQueries({
      queryKey: workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
    });
    await waitFor(() =>
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(
        'blob:workspace-preview-2',
      ),
    );
  });

  it('repairs a missing visible preview and treats an image decode error as view-only loading', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const repository = {
      getManifest: vi.fn(async () => null),
      readAsset: vi.fn(),
    } as unknown as WorkspacePreviewRepository;
    const { generator, queryClient, view } = renderPreview(repository);

    intersect();
    await waitFor(() =>
      expect(generator.repair).toHaveBeenCalledWith(workspaceId),
    );
    expect(view.container.querySelector('img')).toBeNull();

    const durableView = {
      src: 'blob:workspace-preview',
      hasPreview: true,
      needsRepair: false,
      status: 'fresh' as const,
    };
    queryClient.setQueryData(
      workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
      durableView,
    );
    const cachedBeforeDecodeError = queryClient.getQueryData(
      workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
    );
    await waitFor(() =>
      expect(view.container.querySelector('img')).not.toBeNull(),
    );
    const image = view.container.querySelector('img');
    if (!image) throw new Error('Expected a durable preview image');
    fireEvent.error(image);

    expect(view.container.querySelector('img')).toBeNull();
    expect(
      queryClient.getQueryData(
        workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
      ),
    ).toBe(cachedBeforeDecodeError);
  });

  it('repairs a cached visible preview that needs repair without refetching or duplicating the request', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const repository = {
      getManifest: vi.fn(async () => null),
      readAsset: vi.fn(),
    } as unknown as WorkspacePreviewRepository;
    const { generator } = renderPreview(repository, {
      src: null,
      hasPreview: false,
      needsRepair: true,
      status: 'missing',
    });

    expect(generator.repair).not.toHaveBeenCalled();
    intersect();
    intersect();
    await waitFor(() => expect(generator.repair).toHaveBeenCalledOnce());
    expect(generator.repair).toHaveBeenCalledWith(workspaceId);
    expect(repository.getManifest).not.toHaveBeenCalled();
  });

  it('keeps loading and requests repair when a visible local preview asset cannot be read', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const repository = {
      getManifest: vi.fn(async () => manifest()),
      readAsset: vi.fn(async () => {
        throw new Error('preview asset is unavailable');
      }),
    } as unknown as WorkspacePreviewRepository;
    const { generator, view } = renderPreview(repository);

    intersect();
    await waitFor(() =>
      expect(generator.repair).toHaveBeenCalledWith(workspaceId),
    );
    expect(view.container.querySelector('img')).toBeNull();
  });
});
