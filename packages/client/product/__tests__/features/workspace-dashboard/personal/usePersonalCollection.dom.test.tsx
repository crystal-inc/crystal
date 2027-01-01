import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceId, WorkspaceSummary } from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
  useWorkspaceCatalogResourceCache,
} from '@/features/workspace-catalog';
import { usePersonalCollection } from '@/features/workspace-dashboard/personal/queries/usePersonalCollection';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

afterEach(cleanup);

const file = (
  id: string,
  updatedAt: number,
  lastOpenedAt: number | null,
): WorkspaceSummary => ({
  id: id as WorkspaceId,
  name: id,
  location: { kind: 'draft', userId: fakeUserId },
  sortKey: id,
  createdBy: fakeUserId,
  updatedBy: fakeUserId,
  createdAt: 1,
  updatedAt,
  trashedAt: null,
  lastOpenedAt,
  thumbnail: null,
});

/** An account on a server, which can have projects shared with it. */
const hostedWith = (listProjects: () => Promise<unknown>) => ({
  version: 2,
  scope: {
    key: 'account',
    signal: new AbortController().signal,
    assertActive() {},
  },
  api: { catalog: { projects: { list: listProjects } } },
});

function renderCollection<Result>(
  listWorkspaces: () => Promise<WorkspaceSummary[]>,
  read: () => Result,
  hosted?: ReturnType<typeof hostedWith>,
) {
  const { catalog } = createFakeWorkspaceCatalog();
  catalog.listWorkspaces = listWorkspaces;
  const value = {
    catalog,
    hosted,
    identity: { userId: fakeUserId },
    queryOptions: { staleTime: Infinity, retry: false },
  } as unknown as WorkspaceCatalogContextValue;
  const client = new QueryClient();
  return renderHook(
    () => ({ read: read(), cache: useWorkspaceCatalogResourceCache() }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <WorkspaceCatalogContext value={{ status: 'ready', value }}>
            {children}
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      ),
    },
  );
}

describe('usePersonalCollection', () => {
  it('lists the file opened last first, and one never opened by its last change', async () => {
    const { result } = renderCollection(
      async () => [
        file('a-opened-first', 50, 100),
        file('b-opened-last', 10, 400),
        file('c-just-imported', 300, null),
        file('d-opened-between', 500, 200),
      ],
      () => usePersonalCollection('drafts'),
    );

    await waitFor(() => expect(result.current.read.isPending).toBe(false));
    expect(result.current.read.items.map(({ id }) => id)).toEqual([
      'b-opened-last',
      'c-just-imported',
      'd-opened-between',
      'a-opened-first',
    ]);
  });

  it('shows the new name of a file renamed elsewhere at once', async () => {
    const { result } = renderCollection(
      async () => [file('draft', 1, 1)],
      () => usePersonalCollection('drafts'),
    );
    await waitFor(() => expect(result.current.read.isPending).toBe(false));

    act(() => result.current.cache.showName('draft' as WorkspaceId, 'Renamed'));

    await waitFor(() =>
      expect(result.current.read.items.map(({ name }) => name)).toEqual([
        'Renamed',
      ]),
    );
  });

  it.each(['are read', 'cannot be read'] as const)(
    'keeps shared projects that %s out of Drafts',
    async (outcome) => {
      const { result } = renderCollection(
        async () => [file('draft', 1, 1)],
        () => ({
          shared: usePersonalCollection('shared-with-me'),
          drafts: usePersonalCollection('drafts'),
        }),
        hostedWith(async () => {
          if (outcome === 'cannot be read') throw new Error('offline');
          return { items: [{ id: 'project' }], next: null };
        }),
      );
      await waitFor(() =>
        expect(
          outcome === 'cannot be read'
            ? result.current.read.shared.isError
            : result.current.read.shared.projects.length === 1,
        ).toBe(true),
      );
      await waitFor(() =>
        expect(result.current.read.drafts.isPending).toBe(false),
      );
      expect(result.current.read.drafts).toMatchObject({
        projects: [],
        isError: false,
        isFetching: false,
      });
    },
  );

  it('shows the files of a local library once a second try can read them', async () => {
    const answers = [
      async () => Promise.reject(new Error('disk')),
      async () => [file('draft', 1, 1)],
    ];
    const { result } = renderCollection(
      () => answers.shift()!(),
      () => usePersonalCollection('drafts'),
    );
    await waitFor(() => expect(result.current.read.isError).toBe(true));
    await act(async () => void (await result.current.read.refetch()));
    await waitFor(() => expect(result.current.read.isError).toBe(false));
    expect(result.current.read.items).toHaveLength(1);
  });
});
