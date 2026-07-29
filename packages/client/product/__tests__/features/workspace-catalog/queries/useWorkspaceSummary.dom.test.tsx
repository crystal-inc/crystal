import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserId, WorkspaceId, WorkspaceSummary } from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
  useWorkspaceSummary,
  workspaceCatalogQueryKeys,
} from '@/features/workspace-catalog';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../fakeCatalog';

const queryClients = new Set<QueryClient>();

function wrapperFor(
  value: WorkspaceCatalogContextValue,
): ({ children }: { children: ReactNode }) => ReactNode {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClients.add(queryClient);

  return function CatalogTestWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <WorkspaceCatalogContext value={value}>
          {children}
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    );
  };
}

function contextValue(
  catalog: WorkspaceCatalogContextValue['catalog'],
  userId: UserId = fakeUserId,
): WorkspaceCatalogContextValue {
  return {
    catalog,
    identity: { userId },
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
}

function workspaceSummary(
  id: WorkspaceId,
  name = 'Landing page',
): WorkspaceSummary {
  return {
    id,
    name,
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
}

afterEach(() => {
  cleanup();
  for (const client of queryClients) client.clear();
  queryClients.clear();
  vi.restoreAllMocks();
});

describe('useWorkspaceSummary', () => {
  it('discriminates workspace metadata cache entries by identity and workspace id', () => {
    const workspaceId = 'workspace-1' as WorkspaceId;
    const otherUserId = 'other-user' as UserId;

    expect(
      workspaceCatalogQueryKeys.workspaceSummary(fakeUserId, workspaceId),
    ).not.toEqual(
      workspaceCatalogQueryKeys.workspaceSummary(otherUserId, workspaceId),
    );
    expect(
      workspaceCatalogQueryKeys.workspaceSummary(fakeUserId, workspaceId),
    ).not.toEqual(workspaceCatalogQueryKeys.workspaceSummary(fakeUserId, null));
  });

  it('does not read the catalog for a null workspace id', () => {
    const fake = createFakeWorkspaceCatalog();
    const { result } = renderHook(() => useWorkspaceSummary(null), {
      wrapper: wrapperFor(contextValue(fake.catalog)),
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(fake.catalog.getCurrentTeam).not.toHaveBeenCalled();
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
  });

  it('finds a known workspace in the current user Recent collection', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'workspace-1' as WorkspaceId;
    const summary = workspaceSummary(workspaceId);
    vi.mocked(fake.catalog.listWorkspaces).mockResolvedValue([summary]);
    const { result } = renderHook(() => useWorkspaceSummary(workspaceId), {
      wrapper: wrapperFor(contextValue(fake.catalog)),
    });

    await waitFor(() => expect(result.current.data).toEqual(summary));
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledWith({
      kind: 'recent',
      teamId: fakeTeamId,
      userId: fakeUserId,
    });
  });

  it('returns null without creating metadata for an unknown workspace id', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'unknown-workspace' as WorkspaceId;
    const { result } = renderHook(() => useWorkspaceSummary(workspaceId), {
      wrapper: wrapperFor(contextValue(fake.catalog)),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });
});
