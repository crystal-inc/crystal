import type { ReactNode } from 'react';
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
        <WorkspaceCatalogContext value={{ status: 'ready', value }}>
          {children}
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    );
  }
  return CatalogTestWrapper;
}

function stateWrapper(
  state: WorkspaceCatalogState | null,
): ({ children }: { children: ReactNode }) => ReactNode {
  return function CatalogStateWrapper({ children }: { children: ReactNode }) {
    return (
      <WorkspaceCatalogContext value={state}>
        {children}
      </WorkspaceCatalogContext>
    );
  };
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
    vi.mocked(fake.catalog.getWorkspace).mockImplementation(async (id) =>
      id === workspaceId ? summary : null,
    );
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
    expect(fake.catalog.getWorkspace).toHaveBeenCalledWith(workspaceId);
  });

  it('falls back to Untitled without creating metadata for an unknown id', async () => {
    const fake = createFakeWorkspaceCatalog();
    const { result } = renderHook(() => useWorkspaceName('unknown-workspace'), {
      wrapper: wrapperFor(fake.catalog),
    });

    await waitFor(() =>
      expect(fake.catalog.getWorkspace).toHaveBeenCalledWith(
        'unknown-workspace',
      ),
    );
    expect(result.current.name).toBe('Untitled');
    expect(fake.catalog.createWorkspace).not.toHaveBeenCalled();
  });

  it('reports the name as pending until the catalog answers, so no fallback is shown as a name', async () => {
    const fake = createFakeWorkspaceCatalog();
    let answer!: (summary: null) => void;
    vi.mocked(fake.catalog.getWorkspace).mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { result } = renderHook(() => useWorkspaceName('slow-workspace'), {
      wrapper: wrapperFor(fake.catalog),
    });

    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(fake.catalog.getWorkspace).toHaveBeenCalled());
    await act(async () => answer(null));
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(result.current.name).toBe('Untitled');
  });

  it('keeps a null editor route as an inert Untitled fallback', () => {
    const fake = createFakeWorkspaceCatalog();
    const { result } = renderHook(() => useWorkspaceName(null), {
      wrapper: wrapperFor(fake.catalog),
    });

    expect(result.current.name).toBe('Untitled');
    expect(result.current.pending).toBe(false);
    expect(fake.catalog.getWorkspace).not.toHaveBeenCalled();
    expect(fake.catalog.getCurrentTeam).not.toHaveBeenCalled();
    expect(fake.catalog.listWorkspaces).not.toHaveBeenCalled();
  });
});

describe('useWorkspaceNameAvailability', () => {
  // The editor opens before the catalog resolves and keeps running when it
  // never does, so every state the provider can publish — including no provider
  // at all — must map to a presentation the top bar can render.
  it.each([
    { label: 'no provider', state: null, expected: 'unavailable' },
    {
      label: 'still opening',
      state: { status: 'loading' } as const,
      expected: 'loading',
    },
    {
      label: 'failed to open',
      state: { status: 'error', error: new Error('blocked') } as const,
      expected: 'unavailable',
    },
  ])('reports $label as $expected', ({ state, expected }) => {
    const { result } = renderHook(() => useWorkspaceNameAvailability(), {
      wrapper: stateWrapper(state),
    });

    expect(result.current).toBe(expected);
  });

  it('reports a ready catalog as ready', () => {
    const fake = createFakeWorkspaceCatalog();
    const { result } = renderHook(() => useWorkspaceNameAvailability(), {
      wrapper: wrapperFor(fake.catalog),
    });

    expect(result.current).toBe('ready');
  });
});
