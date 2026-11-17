import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CodeProjectResult } from '@repo/api-contracts';
import type { WorkspaceId, WorkspaceOrigin } from '@repo/workspace';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';

const mock = vi.hoisted(() => ({
  owner: 'alice',
  available: true,
  pick: vi.fn(),
  call: vi.fn(),
  bind: vi.fn(),
  scoped: false,
  authenticated: {
    status: 'authenticated',
    principal: { userId: 'test-user', sessionId: 'session' },
  },
}));
vi.mock('@/features/auth/core/authServices', () => ({
  useOptionalAuthServices: () =>
    mock.scoped
      ? {
          session: {
            getSnapshot: () => mock.authenticated,
            subscribe: () => () => undefined,
          },
        }
      : null,
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useOptionalEditorTabsOwner: () => ({ ownerId: mock.owner }),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    files: { pickFiles: mock.pick },
    localAi: mock.available
      ? {
          codeProject: mock.call,
          ...(mock.scoped && { bindCodeProjectScope: mock.bind }),
        }
      : undefined,
  }),
}));
let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  mock.owner = 'alice';
  mock.available = true;
  mock.scoped = false;
  mock.bind.mockReset().mockResolvedValue(undefined);
  mock.call.mockReset().mockImplementation(
    async (
      workspaceId: string,
      input: { action: string },
    ): Promise<CodeProjectResult> =>
      input.action === 'list'
        ? {
            projects: [
              {
                id: workspaceId,
                name: workspaceId,
                directory: `/source/${workspaceId}`,
                workspaceId,
              },
              {
                id: 'other',
                name: 'other',
                directory: '/source/other',
                workspaceId: 'other',
              },
            ],
          }
        : { projects: [] },
  );
  mock.pick.mockReset().mockResolvedValue({ status: 'cancelled' });
});
afterEach(() => {
  cleanup();
  client.clear();
});
it('shares the account catalogue across chats while filtering to the current document', async () => {
  const a = renderHook(() => useWorkspaceProjects('canvas'), { wrapper });
  const b = renderHook(() => useWorkspaceProjects('canvas'), { wrapper });
  await waitFor(() =>
    expect(a.result.current.projects).toEqual([
      {
        id: 'canvas',
        name: 'canvas',
        directory: '/source/canvas',
        workspaceId: 'canvas',
      },
    ]),
  );
  expect(b.result.current.projects).toEqual(a.result.current.projects);
  const other = renderHook(() => useWorkspaceProjects('other'), { wrapper });
  expect(other.result.current.projects.map(({ id }) => id)).toEqual(['other']);
  expect(mock.call).toHaveBeenCalledOnce();
});
it('preserves projects on picker cancellation and never materializes folder bytes', async () => {
  const f = renderHook(() => useWorkspaceProjects('canvas'), { wrapper });
  await waitFor(() => expect(f.result.current.projects).toHaveLength(1));
  await act(() => f.result.current.pickProject());
  expect(mock.pick).toHaveBeenCalledWith({
    kind: 'directory',
    selection: 'single',
  });
  expect(f.result.current.projects).toHaveLength(1);
  expect(
    mock.call.mock.calls.every(([, input]) => input.action === 'list'),
  ).toBe(true);
  const toFile = vi.fn();
  mock.pick.mockResolvedValue({
    status: 'selected',
    files: [
      {
        kind: 'directory',
        name: 'app',
        localReference: { path: '/source/app' },
        toFile,
      },
    ],
  });
  mock.call.mockResolvedValueOnce({
    project: {
      id: 'app',
      name: 'app',
      directory: '/source/app',
      workspaceId: 'canvas',
      status: 'ready',
      connected: true,
    },
  });
  await act(() => f.result.current.pickProject());
  expect(mock.call).toHaveBeenCalledWith(
    'canvas',
    { action: 'connect_folder', directory: '/source/app', add: true },
    expect.any(String),
  );
  expect(toFile).not.toHaveBeenCalled();
});
it.each(['account', 'document', 'return-to-document', 'unmount'] as const)(
  'ignores a picker completed after %s ownership changes',
  async (change) => {
    let finish!: (value: unknown) => void;
    mock.pick.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const f = renderHook(
      ({ workspaceId }) => useWorkspaceProjects(workspaceId),
      {
        wrapper,
        initialProps: { workspaceId: 'canvas' },
      },
    );
    let work!: Promise<void>;
    act(() => {
      work = f.result.current.pickProject();
    });
    await waitFor(() => expect(mock.pick).toHaveBeenCalledOnce());
    if (change === 'account') {
      mock.owner = 'bob';
      f.rerender({ workspaceId: 'canvas' });
    } else if (change === 'unmount') f.unmount();
    else {
      f.rerender({ workspaceId: 'another-canvas' });
      if (change === 'return-to-document')
        f.rerender({ workspaceId: 'canvas' });
    }
    await act(async () => {
      finish({
        status: 'selected',
        files: [
          {
            kind: 'directory',
            name: 'app',
            localReference: { path: '/source/app' },
            toFile: vi.fn(),
          },
        ],
      });
      await work;
    });
    expect(
      mock.call.mock.calls.every(([, input]) => input.action === 'list'),
    ).toBe(true);
  },
);
it('refreshes all views when the native project catalogue changes and detaches in the originating document', async () => {
  const f = renderHook(() => useWorkspaceProjects('canvas'), { wrapper });
  await waitFor(() => expect(f.result.current.projects).toHaveLength(1));
  mock.call.mockResolvedValue({
    projects: [
      {
        id: 'attached',
        name: 'Attached',
        directory: '/Users/test/attached',
        workspaceId: 'canvas',
      },
    ],
  });
  await act(() => f.result.current.refresh());
  await waitFor(() =>
    expect(f.result.current.projects[0]?.id).toBe('attached'),
  );
  await act(() => f.result.current.detach('attached'));
  expect(mock.call).toHaveBeenCalledWith(
    'canvas',
    { action: 'detach', projectId: 'attached' },
    expect.any(String),
  );
});
it('reports unsupported hosts without requesting project metadata', async () => {
  mock.available = false;
  const f = renderHook(() => useWorkspaceProjects('canvas'), { wrapper });
  expect(f.result.current.available).toBe(false);
  expect(f.result.current.pending).toBe(false);
  expect(f.result.current.projects).toEqual([]);
  expect(mock.call).not.toHaveBeenCalled();
});

it('binds the editor to its verified Project before restoring the main folder and reports a missing folder', async () => {
  mock.scoped = true;
  mock.owner = fakeUserId;
  const { catalog, identity } = createFakeWorkspaceCatalog();
  const id = 'project-document' as WorkspaceId;
  const origin: WorkspaceOrigin = {
    kind: 'local',
    libraryId: 'library',
    accountId: fakeUserId,
  };
  const location = {
    kind: 'project',
    projectId: fakeProjectId,
    teamId: fakeTeamId,
  } as const;
  await catalog.createWorkspace({
    id,
    name: 'Design',
    location,
    actorId: fakeUserId,
    at: 1,
  });
  const main = {
    id: 'main',
    name: 'Local app',
    directory: '/source/main',
    workspaceId: id,
    connected: true,
    unavailable: true,
  };
  mock.call.mockResolvedValue({ workspaceProjects: [main] });
  const f = renderHook(() => useWorkspaceProjects(id), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <WorkspaceCatalogContext
          value={{
            status: 'ready',
            value: {
              catalog,
              identity,
              origin,
              queryOptions: {
                networkMode: 'always',
                staleTime: Infinity,
                retry: false,
                refetchOnWindowFocus: false,
              },
              mutationOptions: { networkMode: 'always', retry: false },
            },
          }}
        >
          <WorkspaceDocumentBindingProvider
            value={{ ref: { workspaceId: id, origin } }}
          >
            {children}
          </WorkspaceDocumentBindingProvider>
        </WorkspaceCatalogContext>
      </QueryClientProvider>
    ),
  });
  const scopedOrigin = JSON.stringify(['local', 'library']);
  const binding = {
    origin: scopedOrigin,
    scope: {
      origin: scopedOrigin,
      teamId: fakeTeamId,
      projectId: fakeProjectId,
    },
  };
  await waitFor(() => expect(f.result.current.projects).toEqual([main]));
  expect(mock.bind).toHaveBeenCalledWith(
    id,
    fakeUserId,
    binding,
    expect.any(AbortSignal),
  );
  expect(mock.call).toHaveBeenCalledWith(
    id,
    { action: 'list_workspace' },
    expect.any(String),
    expect.any(AbortSignal),
    binding,
  );
  expect(mock.bind.mock.invocationCallOrder[0]!).toBeLessThan(
    mock.call.mock.invocationCallOrder[0]!,
  );
  expect(f.result.current.error).toBe(
    'The main project folder is missing or inaccessible.',
  );
  mock.call.mockResolvedValue({ projects: [] });
  await act(() => f.result.current.detach(main.id));
  expect(mock.call).toHaveBeenCalledWith(
    id,
    { action: 'detach', projectId: main.id },
    expect.any(String),
    undefined,
    binding,
  );

  vi.mocked(catalog.getWorkspace).mockResolvedValue(null);
  await act(() =>
    client.invalidateQueries({ queryKey: workspaceCatalogQueryKeys.all }),
  );
  await waitFor(() => {
    expect(f.result.current.projects).toEqual([]);
    expect(f.result.current.error).toBe(
      'This document is unavailable in the project catalogue.',
    );
  });
  expect(mock.bind).toHaveBeenLastCalledWith(
    id,
    fakeUserId,
    { origin: scopedOrigin, scope: 'unavailable' },
    expect.any(AbortSignal),
  );
});
