import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkspaceCatalogContextValue,
  WorkspaceCatalogState,
} from '@/features/workspace-catalog';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import {
  useWorkspaceName,
  useWorkspaceNameAvailability,
} from '@/features/editor/core/hooks/useWorkspace';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../workspace-catalog/_fakeCatalog';
import type { WorkspaceId, WorkspaceSummary } from '@repo/workspace';

const queryClients = new Set<QueryClient>();

function readyCatalog(
  catalog: WorkspaceCatalogContextValue['catalog'],
): WorkspaceCatalogContextValue {
  return {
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
}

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
  const value = readyCatalog(catalog);
  function CatalogTestWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <WorkspaceCatalogContext value={{ status: 'ready', value }}>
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
  it('keeps null, unknown, pending and known workspace names scoped to the current route', async () => {
    const fake = createFakeWorkspaceCatalog();
    const workspaceId = 'workspace-1' as WorkspaceId;
    const summary: WorkspaceSummary = {
      id: workspaceId,
      name: 'Landing page',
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
    let answer!: (result: null) => void;
    vi.mocked(fake.catalog.getWorkspace).mockImplementation(async (id) => {
      if (id === workspaceId) return summary;
      if (id === 'slow-workspace')
        return new Promise<null>((resolve) => {
          answer = resolve;
        });
      return null;
    });
    const initialProps: { id: string | null } = { id: null };
    const { result, rerender } = renderHook(
      ({ id }: { id: string | null }) => useWorkspaceName(id),
      { initialProps, wrapper: wrapperFor(fake.catalog) },
    );

    expect(result.current.name).toBe('Untitled');
    expect(result.current.pending).toBe(false);
    expect(fake.catalog.getWorkspace).not.toHaveBeenCalled();
    expect(fake.catalog.getCurrentTeam).not.toHaveBeenCalled();
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();

    rerender({ id: 'unknown-workspace' });
    await waitFor(() => {
      expect(fake.catalog.getWorkspace).toHaveBeenCalledWith(
        'unknown-workspace',
      );
      expect(result.current.pending).toBe(false);
    });
    expect(result.current.name).toBe('Untitled');
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();

    rerender({ id: 'slow-workspace' });
    expect(result.current.pending).toBe(true);
    await waitFor(() =>
      expect(fake.catalog.getWorkspace).toHaveBeenCalledWith('slow-workspace'),
    );
    await act(async () => answer(null));
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.name).toBe('Untitled');

    rerender({ id: workspaceId });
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
    expect(fake.catalog.getWorkspace).toHaveBeenCalledWith(workspaceId);
  });

  it('shows a new name from the moment it is given, and the old one again if it fails', async () => {
    const fake = createFakeWorkspaceCatalog();
    const id = 'workspace-1' as WorkspaceId;
    vi.mocked(fake.catalog.getWorkspace).mockResolvedValue({
      id,
      name: 'Orbit',
      location: { kind: 'draft', userId: fakeUserId },
      sortKey: 'a',
      thumbnail: null,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      lastOpenedAt: 2,
    });
    let written!: () => void;
    vi.mocked(fake.catalog.renameWorkspace).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          written = () => resolve(undefined as never);
        }),
    );
    const { result, rerender } = renderHook(() => useWorkspaceName(id), {
      wrapper: wrapperFor(fake.catalog),
    });
    await waitFor(() => expect(result.current.name).toBe('Orbit'));

    act(() => result.current.rename('Comet'));
    // The render that closes the field has the new name already.
    rerender();
    expect(result.current.name).toBe('Comet');
    await waitFor(() => expect(written).toBeDefined());
    // Written, but the record has not been read again yet.
    await act(async () => written());
    expect(result.current.name).toBe('Comet');

    vi.mocked(fake.catalog.renameWorkspace).mockRejectedValueOnce(
      new Error('disk'),
    );
    act(() => result.current.rename('Nova'));
    await waitFor(() => expect(result.current.name).toBe('Orbit'));
  });
});

describe('useWorkspaceNameAvailability', () => {
  it('tracks unavailable, opening, failed and ready catalog state for a mounted caller', () => {
    let publish!: (state: WorkspaceCatalogState | null) => void;
    function CatalogStateWrapper({ children }: { children: ReactNode }) {
      const [state, setState] = useState<WorkspaceCatalogState | null>(null);

      publish = setState;
      return (
        <WorkspaceCatalogContext value={state}>
          {children}
        </WorkspaceCatalogContext>
      );
    }
    const { result } = renderHook(() => useWorkspaceNameAvailability(), {
      wrapper: CatalogStateWrapper,
    });
    expect(result.current).toBe('unavailable');
    act(() => publish({ status: 'loading' }));
    expect(result.current).toBe('loading');
    act(() => publish({ status: 'error', error: new Error('blocked') }));
    expect(result.current).toBe('unavailable');
    const fake = createFakeWorkspaceCatalog();
    act(() => publish({ status: 'ready', value: readyCatalog(fake.catalog) }));
    expect(result.current).toBe('ready');
  });
});
