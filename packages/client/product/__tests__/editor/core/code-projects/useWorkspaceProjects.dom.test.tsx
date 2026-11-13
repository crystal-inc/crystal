import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CodeProjectResult } from '@repo/api-contracts';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';

const mock = vi.hoisted(() => ({
  owner: 'alice',
  available: true,
  pick: vi.fn(),
  call: vi.fn(),
}));
vi.mock('@/features/editor/core/hooks/useEditorTabs', () => ({
  useOptionalEditorTabsOwner: () => ({ ownerId: mock.owner }),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    files: { pickFiles: mock.pick },
    localAi: mock.available ? { codeProject: mock.call } : undefined,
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
