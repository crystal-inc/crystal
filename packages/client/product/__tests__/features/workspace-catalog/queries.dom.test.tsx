import { RouterProvider } from '@/navigation/RouterProvider';
import { useInvitationLanding } from '@/features/sharing/queries/useInvitationLanding';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { type ReactNode } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  LocalIdentity,
  Project,
  ProjectId,
  Team,
  TeamId,
  UserId,
  Workspace,
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceQuery,
  WorkspaceSummary,
} from '@repo/workspace';
import type { WorkspaceCatalogService } from '@/composition';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import {
  RequireWorkspaceCatalog,
  WorkspaceCatalogProvider,
  useCurrentTeam,
  useProjects,
  useRenameWorkspaceMutation,
  useWorkspaceCollection,
} from '@/features/workspace-catalog';

const userId = 'user-1' as UserId;
const otherUserId = 'user-2' as UserId;
const teamId = 'team-1' as TeamId;
const otherTeamId = 'team-2' as TeamId;
const projectId = 'project-1' as ProjectId;
const otherProjectId = 'project-2' as ProjectId;
const workspaceId = 'workspace-1' as WorkspaceId;
const identity: LocalIdentity = { userId };
const team: Team = {
  id: teamId,
  name: 'Default',
  createdBy: userId,
  createdAt: 1,
  updatedAt: 1,
};
const project: Project = {
  id: projectId,
  teamId,
  name: 'Website',
  sortKey: 'a',
  createdBy: userId,
  updatedBy: userId,
  createdAt: 1,
  updatedAt: 1,
  trashedAt: null,
};
const workspace: WorkspaceSummary = {
  id: workspaceId,
  name: 'Homepage',
  location: { kind: 'project', teamId, projectId },
  sortKey: 'a',
  thumbnail: null,
  createdBy: userId,
  updatedBy: userId,
  createdAt: 1,
  updatedAt: 1,
  trashedAt: null,
  lastOpenedAt: 2,
};
const queryClients = new Set<QueryClient>();

function createFakeCatalog() {
  let listener: (() => void) | undefined;
  const unsubscribe = vi.fn();
  const catalog: WorkspaceCatalog = {
    previews: {} as WorkspaceCatalog['previews'],
    pagePreviews: {} as WorkspaceCatalog['pagePreviews'],
    listTeams: vi.fn(async () => []),
    setCurrentTeam: vi.fn(async () => undefined),
    getWorkspace: vi.fn(async () => null),
    getLocalIdentity: vi.fn(async () => identity),
    getCurrentTeam: vi.fn(async () => team),
    listProjects: vi.fn(async (): Promise<readonly Project[]> => [project]),
    listWorkspaces: vi.fn(
      async (): Promise<readonly WorkspaceSummary[]> => [workspace],
    ),
    createProject: vi.fn(async (input) => {
      listener?.();
      return {
        ...input,
        sortKey: 'b',
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
    }),
    createWorkspace: vi.fn(async (input): Promise<Workspace> => {
      listener?.();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return {
        ...input,
        sortKey: 'b',
        thumbnail: null,
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
    }),
    renameWorkspace: vi.fn(async () => {
      listener?.();
    }),
    moveWorkspace: vi.fn(async () => {
      listener?.();
    }),
    trashWorkspace: vi.fn(async () => {
      listener?.();
    }),
    recordVisit: vi.fn(async () => {
      listener?.();
    }),
    subscribe: vi.fn((nextListener) => {
      listener = nextListener;
      return unsubscribe;
    }),
    destroy: vi.fn(async () => undefined),
  };
  return { catalog, emit: () => listener?.(), unsubscribe };
}

function createService(catalog: WorkspaceCatalog): WorkspaceCatalogService {
  const localService = createTestProductServices().workspaceCatalog;
  return {
    ...localService,
    createWorkspaceCatalog: async () => catalog,
  };
}

function renderCatalog(
  catalog: WorkspaceCatalog,
  children: ReactNode,
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  }),
) {
  const service = createService(catalog);
  queryClients.add(queryClient);
  return {
    queryClient,
    service,
    ...render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceCatalogProvider service={service}>
          <RequireWorkspaceCatalog>{children}</RequireWorkspaceCatalog>
        </WorkspaceCatalogProvider>
      </QueryClientProvider>,
    ),
  };
}

function Collection({
  query,
  label,
}: {
  query: WorkspaceQuery;
  label: string;
}) {
  const result = useWorkspaceCollection(query);
  if (result.isPending) return <p>{label} loading</p>;
  if (result.isError) return <p role='alert'>{label} failed</p>;
  return (
    <p>{`${label}: ${result.data.map((item) => item.name).join(', ')}`}</p>
  );
}

afterEach(() => {
  cleanup();
  for (const queryClient of queryClients) queryClient.clear();
  queryClients.clear();
  onlineManager.setOnline(true);
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value: true,
  });
});

describe('workspace catalog query keys', () => {
  it('include every identity and location discriminator', () => {
    const keys = [
      workspaceCatalogQueryKeys.currentTeam(userId),
      workspaceCatalogQueryKeys.currentTeam(otherUserId),
      workspaceCatalogQueryKeys.projects(teamId),
      workspaceCatalogQueryKeys.projects(otherTeamId),
      workspaceCatalogQueryKeys.collection({
        kind: 'recent',
        teamId,
        userId,
      }),
      workspaceCatalogQueryKeys.collection({
        kind: 'recent',
        teamId,
        userId: otherUserId,
      }),
      workspaceCatalogQueryKeys.collection({
        kind: 'project',
        teamId,
        projectId,
      }),
      workspaceCatalogQueryKeys.collection({
        kind: 'project',
        teamId,
        projectId: otherProjectId,
      }),
    ];

    expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(
      keys.length,
    );
    expect(
      workspaceCatalogQueryKeys.collection({
        kind: 'recent',
        teamId,
        userId,
      }),
    ).toEqual(['workspace-catalog', 'collections', 'recent', teamId, userId]);
    expect(
      workspaceCatalogQueryKeys.collection({
        kind: 'project',
        teamId,
        projectId,
      }),
    ).toEqual([
      'workspace-catalog',
      'collections',
      'project',
      teamId,
      projectId,
    ]);
  });
});

describe('workspace catalog hooks', () => {
  it('reuse cached port reads across consumers and refetch after a catalog event', async () => {
    const fake = createFakeCatalog();
    const query: WorkspaceQuery = {
      kind: 'project',
      teamId,
      projectId,
    };
    const view = renderCatalog(
      fake.catalog,
      <>
        <Collection label='First' query={query} />
        <Collection label='Second' query={query} />
      </>,
    );

    expect(await screen.findByText('First: Homepage')).not.toBeNull();
    expect(screen.getByText('Second: Homepage')).not.toBeNull();
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce();

    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <WorkspaceCatalogProvider service={view.service}>
          <RequireWorkspaceCatalog>
            <Collection label='First' query={query} />
          </RequireWorkspaceCatalog>
        </WorkspaceCatalogProvider>
      </QueryClientProvider>,
    );
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce();

    fake.emit();

    await waitFor(() =>
      expect(fake.catalog.listWorkspaces).toHaveBeenCalledTimes(2),
    );
  });

  it('runs local catalog queries while TanStack and the browser are offline', async () => {
    const fake = createFakeCatalog();
    onlineManager.setOnline(false);
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });

    function OfflineQueries() {
      const currentTeam = useCurrentTeam();
      const projects = useProjects(teamId);
      const recent = useWorkspaceCollection({
        kind: 'recent',
        teamId,
        userId,
      });
      if (currentTeam.isPending || projects.isPending || recent.isPending) {
        return <p role='status'>Reading offline</p>;
      }
      return (
        <p>{`${currentTeam.data!.name}/${projects.data![0]?.name}/${recent.data![0]?.name}`}</p>
      );
    }

    renderCatalog(fake.catalog, <OfflineQueries />);

    expect(await screen.findByText('Default/Website/Homepage')).not.toBeNull();
    expect(fake.catalog.getLocalIdentity).toHaveBeenCalledOnce();
    expect(fake.catalog.getCurrentTeam).toHaveBeenCalledOnce();
    expect(fake.catalog.listProjects).toHaveBeenCalledWith(teamId);
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledWith({
      kind: 'recent',
      teamId,
      userId,
    });
  });

  it('does not retry a failing local catalog query', async () => {
    const fake = createFakeCatalog();
    vi.mocked(fake.catalog.listProjects).mockRejectedValue(
      new Error('projects failed'),
    );
    const retryingClient = new QueryClient({
      defaultOptions: {
        queries: { retry: 3, retryDelay: 0 },
        mutations: { retry: false },
      },
    });

    function FailingProjects() {
      const projects = useProjects(teamId);
      if (projects.isPending) return <p role='status'>Reading projects</p>;
      if (projects.isError) {
        return <p role='alert'>{projects.error.message}</p>;
      }
      return <p>Unexpected success</p>;
    }

    renderCatalog(fake.catalog, <FailingProjects />, retryingClient);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'projects failed',
    );
    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
  });

  it('runs mutations offline and refetches every active catalog read once from its catalog event', async () => {
    const fake = createFakeCatalog();
    onlineManager.setOnline(false);
    const query: WorkspaceQuery = {
      kind: 'project',
      teamId,
      projectId,
    };

    function MutationHarness() {
      const currentTeam = useCurrentTeam();
      const projects = useProjects(teamId);
      const collection = useWorkspaceCollection(query);
      const renameWorkspace = useRenameWorkspaceMutation();
      if (currentTeam.isPending || projects.isPending || collection.isPending) {
        return <p role='status'>Loading catalog</p>;
      }
      return (
        <>
          <p>{`${currentTeam.data!.name}/${projects.data![0]?.name}/${collection.data![0]?.name}`}</p>
          {renameWorkspace.isSuccess && <p role='status'>Workspace renamed</p>}
          <button
            type='button'
            onClick={() =>
              renameWorkspace.mutate({
                id: workspaceId,
                name: 'Details',
              })
            }
          >
            Rename file
          </button>
        </>
      );
    }

    renderCatalog(fake.catalog, <MutationHarness />);
    expect(await screen.findByText('Default/Website/Homepage')).not.toBeNull();

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Rename file' }));

    expect(await screen.findByText('Workspace renamed')).not.toBeNull();
    expect(fake.catalog.renameWorkspace).toHaveBeenCalledOnce();
    expect(fake.catalog.getCurrentTeam).toHaveBeenCalledTimes(2);
    expect(fake.catalog.listProjects).toHaveBeenCalledTimes(2);
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledTimes(2);
  });

  it('emits nothing and preserves every cached read when a mutation fails', async () => {
    const fake = createFakeCatalog();
    vi.mocked(fake.catalog.renameWorkspace).mockRejectedValueOnce(
      new Error('rename failed'),
    );
    const query: WorkspaceQuery = {
      kind: 'project',
      teamId,
      projectId,
    };

    function FailedMutationHarness() {
      const currentTeam = useCurrentTeam();
      const projects = useProjects(teamId);
      const collection = useWorkspaceCollection(query);
      const renameWorkspace = useRenameWorkspaceMutation();
      if (currentTeam.isPending || projects.isPending || collection.isPending) {
        return <p role='status'>Loading catalog</p>;
      }
      return (
        <>
          <p>{`${currentTeam.data!.name}/${projects.data![0]?.name}/${collection.data![0]?.name}`}</p>
          {renameWorkspace.isError && (
            <p role='alert'>{renameWorkspace.error.message}</p>
          )}
          <button
            type='button'
            onClick={() =>
              renameWorkspace.mutate({
                id: workspaceId,
                name: 'Changed',
              })
            }
          >
            Rename file
          </button>
        </>
      );
    }

    renderCatalog(fake.catalog, <FailedMutationHarness />);
    expect(await screen.findByText('Default/Website/Homepage')).not.toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Rename file' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'rename failed',
    );
    expect(screen.getByText('Default/Website/Homepage')).not.toBeNull();
    expect(fake.catalog.getCurrentTeam).toHaveBeenCalledOnce();
    expect(fake.catalog.listProjects).toHaveBeenCalledOnce();
    expect(fake.catalog.listWorkspaces).toHaveBeenCalledOnce();
  });
});

it('invitation inspection retains its original single catalog prefix and never caches the invitation credential', () => {
  const client = new QueryClient();
  queryClients.add(client);
  const value: WorkspaceCatalogContextValue = {
    catalog: createFakeCatalog().catalog,
    identity,
    queryOptions: {
      networkMode: 'always',
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      retry: false,
    },
    mutationOptions: { networkMode: 'always', retry: false },
  };
  function Inspection() {
    useInvitationLanding('uncached-private-invitation');
    return null;
  }
  render(
    <RouterProvider>
      <QueryClientProvider client={client}>
        <WorkspaceCatalogContext value={{ status: 'ready', value }}>
          <Inspection />
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    </RouterProvider>,
  );
  expect(client.getQueryCache().getAll()).toHaveLength(1);
  const key = client.getQueryCache().getAll()[0]!.queryKey;
  expect(key).toEqual([
    ...workspaceCatalogQueryKeys.all,
    'invitation-landing',
    undefined,
    expect.any(String),
  ]);
  expect(key).not.toContain('uncached-private-invitation');
});
