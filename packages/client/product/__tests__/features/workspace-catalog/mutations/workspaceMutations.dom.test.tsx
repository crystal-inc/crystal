import {
  CommittedWorkspaceError,
  createHostedCatalogScope,
  createHostedCatalogApi,
  createResourceLinkContext,
} from '@/features/workspace-catalog';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import type { ReactNode } from 'react';
import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  ProjectId,
  WorkspaceId,
  WorkspaceLocation,
} from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
  useCreateProjectMutation,
  useCreateWorkspaceMutation,
  useMoveWorkspaceMutation,
  useRenameWorkspaceMutation,
  useTrashWorkspaceMutation,
} from '@/features/workspace-catalog';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import type { AgentWorkFile } from '@/features/agent/application/agentFileStatuses';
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
      mutations: { retry: 3, retryDelay: 0 },
    },
  });
  queryClients.add(queryClient);

  return {
    queryClient,
    wrapper({ children }: { children: ReactNode }) {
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

function expectLatestMutationPolicy(queryClient: QueryClient) {
  const mutation = queryClient.getMutationCache().getAll().at(-1);
  expect(mutation?.options.networkMode).toBe('always');
  const retry = mutation?.options.retry;
  if (typeof retry === 'function') {
    expect(retry(0, new Error('ordinary failure'))).toBe(false);
    expect(retry(5, new Error('ordinary failure'))).toBe(false);
  } else expect(retry).toBe(false);
}

afterEach(() => {
  cleanup();
  for (const queryClient of queryClients) queryClient.clear();
  queryClients.clear();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
});

describe('workspace catalog mutation hooks', () => {
  it('creates a trimmed project and returns the canonical catalog id', async () => {
    const fake = createFakeWorkspaceCatalog();
    const canonicalId = 'canonical-project' as ProjectId;
    vi.spyOn(Date, 'now').mockReturnValue(42);
    vi.mocked(fake.catalog.createProject).mockImplementation(async (input) => {
      const project: Project = {
        ...input,
        id: canonicalId,
        sortKey: 'a',
        createdBy: input.actorId,
        updatedBy: input.actorId,
        createdAt: input.at,
        updatedAt: input.at,
        trashedAt: null,
      };
      return project;
    });
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useCreateProjectMutation(), {
      wrapper: harness.wrapper,
    });

    let createdId: ProjectId | undefined;
    await act(async () => {
      createdId = await result.current.mutateAsync('  Website  ');
    });

    expect(createdId).toBe(canonicalId);
    expect(fake.catalog.createProject).toHaveBeenCalledWith({
      id: expect.any(String),
      teamId: fakeTeamId,
      name: 'Website',
      actorId: fakeUserId,
      at: 42,
    });
    expectLatestMutationPolicy(harness.queryClient);
  });

  it('creates workspaces at the two independently selected project locations', async () => {
    const fake = createFakeWorkspaceCatalog();
    vi.spyOn(Date, 'now').mockReturnValue(43);
    const harness = catalogHarness(contextValue(fake.catalog));
    const seeded = {
      kind: 'project',
      teamId: fakeTeamId,
      projectId: fakeProjectId,
    } satisfies WorkspaceLocation;
    const another = {
      kind: 'project',
      teamId: fakeTeamId,
      projectId: 'project-1' as ProjectId,
    } satisfies WorkspaceLocation;
    const { result } = renderHook(
      () => ({
        seeded: useCreateWorkspaceMutation(seeded),
        another: useCreateWorkspaceMutation(another),
      }),
      { wrapper: harness.wrapper },
    );

    await act(async () => {
      await result.current.seeded.mutateAsync();
    });
    expect(fake.catalog.createWorkspace).toHaveBeenNthCalledWith(1, {
      id: expect.any(String),
      name: 'Untitled',
      location: seeded,
      actorId: fakeUserId,
      at: 43,
    });
    expectLatestMutationPolicy(harness.queryClient);

    await act(async () => {
      await result.current.another.mutateAsync();
    });
    expect(fake.catalog.createWorkspace).toHaveBeenNthCalledWith(2, {
      id: expect.any(String),
      name: 'Untitled',
      location: another,
      actorId: fakeUserId,
      at: 43,
    });
    expect(fake.catalog.createWorkspace).toHaveBeenCalledTimes(2);
    expectLatestMutationPolicy(harness.queryClient);
  });

  it('passes each workspace, actor and operation time to rename, move and trash', async () => {
    const fake = createFakeWorkspaceCatalog();
    const now = vi.spyOn(Date, 'now');
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(
      () => ({
        rename: useRenameWorkspaceMutation(),
        move: useMoveWorkspaceMutation(),
        trash: useTrashWorkspaceMutation(),
      }),
      { wrapper: harness.wrapper },
    );

    const renameId = 'workspace-rename' as WorkspaceId;
    now.mockReturnValue(44);
    await act(async () => {
      await result.current.rename.mutateAsync({
        id: renameId,
        name: 'New name',
      });
    });
    expect(fake.catalog.renameWorkspace).toHaveBeenCalledExactlyOnceWith({
      id: renameId,
      name: 'New name',
      actorId: fakeUserId,
      at: 44,
    });
    expectLatestMutationPolicy(harness.queryClient);

    const moveId = 'workspace-move' as WorkspaceId;
    const location: WorkspaceLocation = {
      kind: 'project',
      teamId: fakeTeamId,
      projectId: 'project-1' as ProjectId,
    };
    now.mockReturnValue(45);
    await act(async () => {
      await result.current.move.mutateAsync({ id: moveId, location });
    });
    expect(fake.catalog.moveWorkspace).toHaveBeenCalledExactlyOnceWith({
      id: moveId,
      location,
      actorId: fakeUserId,
      at: 45,
    });
    expectLatestMutationPolicy(harness.queryClient);

    const trashId = 'workspace-trash' as WorkspaceId;
    now.mockReturnValue(46);
    await act(async () => {
      await result.current.trash.mutateAsync(trashId);
    });
    expect(fake.catalog.trashWorkspace).toHaveBeenCalledExactlyOnceWith(
      trashId,
      fakeUserId,
      46,
    );
    expectLatestMutationPolicy(harness.queryClient);
  });

  it.each(['local', 'hosted'] as const)(
    'stops the agent in a %s file on this device before trashing it',
    async (kind) => {
      const fake = createFakeWorkspaceCatalog();
      const id = 'workspace-trash' as WorkspaceId;
      const order: string[] = [];
      let stopped!: () => void;
      const stopFile = vi.fn(async (file: AgentWorkFile) => {
        order.push(`stop ${file.libraryId}/${file.documentId}`);
        await new Promise<void>((resolve) => {
          stopped = resolve;
        });
        order.push('stopped');
      });
      vi.mocked(fake.catalog.trashWorkspace).mockImplementation(async () => {
        order.push('trash');
      });
      const harness = catalogHarness({
        ...contextValue(fake.catalog),
        origin:
          kind === 'local'
            ? { kind, accountId: fakeUserId, libraryId: 'library' }
            : {
                kind,
                accountId: fakeUserId,
                endpoint: 'https://crystal.example',
                sessionId: 'session',
              },
      });
      const { result } = renderHook(() => useTrashWorkspaceMutation(), {
        wrapper: ({ children }) => (
          <AgentSessionProvider
            service={{ work: { stopFile } } as unknown as AgentSessionService}
          >
            <harness.wrapper>{children}</harness.wrapper>
          </AgentSessionProvider>
        ),
      });
      await act(async () => {
        const trashing = result.current.mutateAsync(id);
        if (kind === 'local') {
          await vi.waitFor(() => expect(stopFile).toHaveBeenCalled());
          expect(order).toEqual(['stop library/workspace-trash']);
          stopped();
        }
        await trashing;
      });
      expect(order).toEqual(
        kind === 'local'
          ? ['stop library/workspace-trash', 'stopped', 'trash']
          : ['trash'],
      );
    },
  );

  it('runs with the injected local policy without retrying failures', async () => {
    const fake = createFakeWorkspaceCatalog();
    const id = 'workspace-1' as WorkspaceId;
    vi.mocked(fake.catalog.renameWorkspace).mockRejectedValue(
      new Error('rename failed'),
    );
    onlineManager.setOnline(false);
    const harness = catalogHarness(contextValue(fake.catalog));
    const { result } = renderHook(() => useRenameWorkspaceMutation(), {
      wrapper: harness.wrapper,
    });

    await expect(
      act(async () =>
        result.current.mutateAsync({
          id,
          name: 'Changed',
        }),
      ),
    ).rejects.toThrow('rename failed');

    expect(fake.catalog.renameWorkspace).toHaveBeenCalledOnce();
    expectLatestMutationPolicy(harness.queryClient);
  });
});

it('never retries a committed workspace setup failure under an otherwise retrying mutation policy', async () => {
  const fake = createFakeWorkspaceCatalog();
  const scope = createHostedCatalogScope({
    baseUrl: 'https://api.test',
    session: signedInProductAuth().session,
  });
  const runtime = {
    scope,
    api: createHostedCatalogApi(scope),
    links: createResourceLinkContext({ scope }),
    version: 2 as const,
  };
  const error = new CommittedWorkspaceError(
    {
      runtime,
      origin: runtime.links.capture({
        kind: 'workspace',
        id: 'already-created',
      }),
      phase: 'materialization',
    },
    new Error('setup failed'),
  );
  vi.mocked(fake.catalog.createWorkspace).mockRejectedValue(error);
  const value = contextValue(fake.catalog);
  value.mutationOptions = { networkMode: 'always', retry: 3 };
  const harness = catalogHarness(value);
  const { result } = renderHook(
    () =>
      useCreateWorkspaceMutation({
        kind: 'project',
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      }),
    { wrapper: harness.wrapper },
  );
  await act(async () => {
    await expect(result.current.mutateAsync()).rejects.toBe(error);
  });
  expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce();
  const retry = harness.queryClient.getMutationCache().getAll().at(-1)
    ?.options.retry;
  expect(typeof retry).toBe('function');
  if (typeof retry === 'function') {
    expect(retry(0, error)).toBe(false);
    expect(retry(0, new Error('ordinary failure'))).toBe(true);
    expect(retry(3, new Error('ordinary failure'))).toBe(false);
  }
  scope.destroy();
});
