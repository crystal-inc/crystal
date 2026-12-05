import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type {
  WorkspaceId,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WorkspacePreviewRuntimeContext,
  type WorkspacePreviewRuntime,
} from '@/features/workspace-preview/context/WorkspacePreviewRuntimeContext';
import { workspacePreviewQueryKeys } from '@/features/workspace-preview/queries/queryKeys';
import { useWorkspacePreview } from '@/features/workspace-preview/queries/useWorkspacePreview';
import { WorkspacePreviewUrlRegistry } from '@/features/workspace-preview/storage/WorkspacePreviewUrlRegistry';
import { useAppThemeStore } from '@/shared/stores/theme';

const queryClients = new Set<QueryClient>();
const workspaceId = 'workspace-1' as WorkspaceId;

function manifest(
  overrides: Partial<WorkspacePreviewManifest> = {},
): WorkspacePreviewManifest {
  return {
    workspaceId,
    preset: 'workspace-card-v1',
    rendererVersion: '8:dark',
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
    ...overrides,
  };
}

function createHarness(repository: WorkspacePreviewRepository) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClients.add(queryClient);
  let nextUrl = 0;
  const registry = new WorkspacePreviewUrlRegistry({
    createObjectUrl: vi.fn(() => `blob:preview-${++nextUrl}`),
    revokeObjectUrl: vi.fn(),
  });
  const value: WorkspacePreviewRuntime = {
    repository,
    generator: { repair: vi.fn(async () => undefined) } as never,
    urlRegistry: registry,
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };

  return {
    queryClient,
    registry,
    wrapper: function WorkspacePreviewTestWrapper({
      children,
    }: {
      children: ReactNode;
    }) {
      return (
        <QueryClientProvider client={queryClient}>
          <WorkspacePreviewRuntimeContext value={{ status: 'ready', value }}>
            {children}
          </WorkspacePreviewRuntimeContext>
        </QueryClientProvider>
      );
    },
  };
}

beforeEach(() => {
  useAppThemeStore.getState().setTheme('dark');
});

afterEach(() => {
  cleanup();
  for (const queryClient of queryClients) queryClient.clear();
  queryClients.clear();
  vi.restoreAllMocks();
});

describe('useWorkspacePreview', () => {
  it('only reads and presents previews from the current renderer version and theme', async () => {
    let current = manifest({ rendererVersion: '2' });
    const repository = {
      getManifest: vi.fn(async () => current),
      readAsset: vi.fn(async () => ({
        bytes: new Uint8Array([1]),
        mimeType: 'image/jpeg' as const,
      })),
    } as unknown as WorkspacePreviewRepository;
    const harness = createHarness(repository);
    const { result } = renderHook(() => useWorkspacePreview(workspaceId), {
      wrapper: harness.wrapper,
    });
    const queryKey = workspacePreviewQueryKeys.detail(workspaceId, 'dark');
    const expectHidden = () =>
      expect(result.current.data).toMatchObject({
        src: null,
        hasPreview: false,
        needsRepair: true,
      });

    await waitFor(expectHidden);
    current = manifest({ rendererVersion: '5:dark' });
    await act(async () => {
      await harness.queryClient.invalidateQueries({ queryKey });
    });
    expectHidden();
    expect(repository.getManifest).toHaveBeenCalledTimes(2);
    expect(repository.readAsset).not.toHaveBeenCalled();

    current = manifest();
    await act(async () => {
      await harness.queryClient.invalidateQueries({ queryKey });
    });
    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        src: 'blob:preview-1',
        hasPreview: true,
        needsRepair: false,
      }),
    );
    act(() => useAppThemeStore.getState().setTheme('light'));
    await waitFor(expectHidden);
    expect(repository.getManifest).toHaveBeenCalledTimes(4);
    expect(repository.readAsset).toHaveBeenCalledExactlyOnceWith('preview-1');
  });

  it('uses an always-online-independent local query without focus refetching', async () => {
    const repository = {
      getManifest: vi.fn(async () => null),
      readAsset: vi.fn(),
    } as unknown as WorkspacePreviewRepository;
    const harness = createHarness(repository);
    const { result } = renderHook(() => useWorkspacePreview(workspaceId), {
      wrapper: harness.wrapper,
    });

    await waitFor(() => expect(result.current.data?.status).toBe('missing'));
    const query = harness.queryClient.getQueryCache().find({
      queryKey: workspacePreviewQueryKeys.detail(workspaceId, 'dark'),
    });

    expect(query?.options).toMatchObject({
      networkMode: 'always',
      refetchOnWindowFocus: false,
    });
    expect(repository.getManifest).toHaveBeenCalledOnce();
    expect(repository.readAsset).not.toHaveBeenCalled();
  });

  it('keeps the URL across transitional states and replaces only a committed reference', async () => {
    let current = manifest();
    const repository = {
      getManifest: vi.fn(async () => current),
      readAsset: vi.fn(async function (
        this: WorkspacePreviewRepository,
        reference: string,
      ) {
        if (this !== repository)
          throw new Error('repository receiver was lost');
        return {
          bytes: new Uint8Array([reference === 'preview-1' ? 1 : 2]),
          mimeType: 'image/jpeg' as const,
        };
      }),
    } as unknown as WorkspacePreviewRepository;
    const harness = createHarness(repository);
    const { result } = renderHook(() => useWorkspacePreview(workspaceId), {
      wrapper: harness.wrapper,
    });
    const queryKey = workspacePreviewQueryKeys.detail(workspaceId, 'dark');

    await waitFor(() =>
      expect(result.current.data?.src).toBe('blob:preview-1'),
    );
    expect(repository.readAsset).toHaveBeenCalledExactlyOnceWith('preview-1');
    for (const status of ['stale', 'generating', 'failed'] as const) {
      current = manifest({ status });
      await act(async () => {
        await harness.queryClient.invalidateQueries({ queryKey });
      });
      await waitFor(() =>
        expect(result.current.data).toMatchObject({
          status,
          src: 'blob:preview-1',
          hasPreview: true,
          needsRepair: true,
        }),
      );
    }

    current = manifest({ reference: 'preview-2' });
    await act(async () => {
      await harness.queryClient.invalidateQueries({ queryKey });
    });
    await waitFor(() =>
      expect(result.current.data?.src).toBe('blob:preview-2'),
    );
    expect(repository.readAsset).toHaveBeenLastCalledWith('preview-2');
  });

  it('uses a remote HTTPS preview directly without loading local bytes', async () => {
    const repository = {
      getManifest: vi.fn(async () =>
        manifest({ reference: 'https://cdn.example/previews/workspace.png' }),
      ),
      readAsset: vi.fn(),
    } as unknown as WorkspacePreviewRepository;
    const harness = createHarness(repository);
    const { result } = renderHook(() => useWorkspacePreview(workspaceId), {
      wrapper: harness.wrapper,
    });

    await waitFor(() =>
      expect(result.current.data?.src).toBe(
        'https://cdn.example/previews/workspace.png',
      ),
    );
    expect(repository.readAsset).not.toHaveBeenCalled();
  });
});
