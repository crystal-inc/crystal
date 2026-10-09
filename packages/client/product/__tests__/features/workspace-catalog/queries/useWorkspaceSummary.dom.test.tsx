import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  TeamId,
  UserId,
  WorkspaceId,
  WorkspaceSummary,
} from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
  useWorkspaceSummary,
} from '@/features/workspace-catalog';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../_fakeCatalog';

const queryClients = new Set<QueryClient>();

function catalogHarness(value: WorkspaceCatalogContextValue) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClients.add(queryClient);

  return {
    queryClient,
    wrapper: function CatalogTestWrapper({
      children,
    }: {
      children: ReactNode;
    }) {
      return (
        <QueryClientProvider client={queryClient}>
          <WorkspaceCatalogContext value={{ status: 'ready', value }}>
            {children}
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      );
    },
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
      kind: 'project',
      teamId: fakeTeamId,
      projectId: fakeProjectId,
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
  it('uses identity and workspace metadata independently of selected Team', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'workspace-1' as WorkspaceId;
    const summary = workspaceSummary(workspaceId);
    vi.mocked(fake.catalog.getWorkspace).mockResolvedValue(summary);
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useWorkspaceSummary(workspaceId), {
      wrapper: harness.wrapper,
    });

    await waitFor(() => expect(result.current.data).toEqual(summary));
    expect(
      harness.queryClient.getQueryState(
        workspaceCatalogQueryKeys.workspaceSummary(
          fakeTeamId,
          fakeUserId,
          workspaceId,
        ),
      ),
    ).toBeDefined();
  });

  it('discriminates workspace metadata by identity and resource, never selected Team', () => {
    const workspaceId = 'workspace-1' as WorkspaceId;
    const otherTeamId = 'other-team' as TeamId;
    const otherUserId = 'other-user' as UserId;

    expect(
      workspaceCatalogQueryKeys.workspaceSummary(
        fakeTeamId,
        fakeUserId,
        workspaceId,
      ),
    ).toEqual(
      workspaceCatalogQueryKeys.workspaceSummary(
        otherTeamId,
        fakeUserId,
        workspaceId,
      ),
    );
    expect(
      workspaceCatalogQueryKeys.workspaceSummary(
        fakeTeamId,
        fakeUserId,
        workspaceId,
      ),
    ).not.toEqual(
      workspaceCatalogQueryKeys.workspaceSummary(
        fakeTeamId,
        otherUserId,
        workspaceId,
      ),
    );
    expect(
      workspaceCatalogQueryKeys.workspaceSummary(
        fakeTeamId,
        fakeUserId,
        workspaceId,
      ),
    ).not.toEqual(
      workspaceCatalogQueryKeys.workspaceSummary(fakeTeamId, fakeUserId, null),
    );
  });

  it('does not read the catalog for a null workspace id', () => {
    const fake = createFakeWorkspaceCatalog();
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useWorkspaceSummary(null), {
      wrapper: harness.wrapper,
    });

    expect(result.current.fetchStatus).toBe('idle');
    expect(fake.catalog.getCurrentTeam).not.toHaveBeenCalled();
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
  });

  it('resolves a workspace directly without a visit or Team preference', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'workspace-1' as WorkspaceId;
    const summary = workspaceSummary(workspaceId);
    vi.mocked(fake.catalog.getWorkspace).mockResolvedValue(summary);
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useWorkspaceSummary(workspaceId), {
      wrapper: harness.wrapper,
    });

    await waitFor(() => expect(result.current.data).toEqual(summary));
    expect(fake.catalog.getWorkspace).toHaveBeenCalledWith(workspaceId);
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
    expect(fake.catalog.getCurrentTeam).not.toHaveBeenCalled();
  });

  it('returns null without creating metadata for an unknown workspace id', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'unknown-workspace' as WorkspaceId;
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useWorkspaceSummary(workspaceId), {
      wrapper: harness.wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('surfaces a direct metadata lookup failure through the summary query', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'workspace-1' as WorkspaceId;
    const error = new Error('Unable to read workspace metadata');
    vi.mocked(fake.catalog.getWorkspace).mockRejectedValue(error);
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useWorkspaceSummary(workspaceId), {
      wrapper: harness.wrapper,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(error);
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
  });
});
