import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceCatalogContextValue } from '@/features/workspace-catalog';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import { useWorkspaceName } from '@/features/editor/core/hooks/useWorkspace';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../../workspace-catalog/_fakeCatalog';
import type { WorkspaceId, WorkspaceSummary } from '@repo/workspace';

const queryClients = new Set<QueryClient>();

function wrapperFor(
  catalog: WorkspaceCatalogContextValue['catalog'],
): ({ children }: { children: ReactNode }) => ReactNode {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClients.add(queryClient);
  const value: WorkspaceCatalogContextValue = {
    catalog,
    identity: { userId: fakeUserId },
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
  function CatalogTestWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <WorkspaceCatalogContext value={value}>
          {children}
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    );
  }
  return CatalogTestWrapper;
}

afterEach(() => {
  cleanup();
  for (const client of queryClients) client.clear();
  queryClients.clear();
  vi.restoreAllMocks();
});

describe('useWorkspaceName', () => {
  it('reads and renames a known workspace through the catalog', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'workspace-1' as WorkspaceId;
    const summary: WorkspaceSummary = {
      id: workspaceId,
      name: 'Landing page',
      location: {
        kind: 'draft',
        teamId: fakeTeamId,
        ownerId: fakeUserId,
      },
      sortKey: 'a',
      thumbnail: null,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      lastOpenedAt: 2,
    };
    vi.mocked(fake.catalog.listWorkspaces).mockResolvedValue([summary]);
    const { result } = renderHook(() => useWorkspaceName(workspaceId), {
      wrapper: wrapperFor(fake.catalog),
    });

    await waitFor(() => expect(result.current.name).toBe('Landing page'));
    act(() => result.current.rename('New name'));

    await waitFor(() =>
      expect(fake.catalog.renameWorkspace).toHaveBeenCalledWith({
        id: workspaceId,
        name: 'New name',
        actorId: fakeUserId,
        at: expect.any(Number),
      }),
    );
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('falls back to Untitled without creating metadata for an unknown id', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { result } = renderHook(() => useWorkspaceName('unknown-workspace'), {
      wrapper: wrapperFor(fake.catalog),
    });

    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce(),
    );
    expect(result.current.name).toBe('Untitled');
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('keeps a null editor route as an inert Untitled fallback', () => {
    const fake = createFakeWorkspaceCatalog();
    const { result } = renderHook(() => useWorkspaceName(null), {
      wrapper: wrapperFor(fake.catalog),
    });

    expect(result.current.name).toBe('Untitled');
    expect(fake.catalog.getCurrentTeam).not.toHaveBeenCalled();
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
  });
});
