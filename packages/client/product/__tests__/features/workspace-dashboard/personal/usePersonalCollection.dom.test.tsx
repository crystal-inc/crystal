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

function renderCollection(files: WorkspaceSummary[]) {
  const { catalog } = createFakeWorkspaceCatalog();
  catalog.listWorkspaces = async () => files;
  const value = {
    catalog,
    identity: { userId: fakeUserId },
    queryOptions: { staleTime: Infinity, retry: false },
  } as unknown as WorkspaceCatalogContextValue;
  const client = new QueryClient();
  return renderHook(
    () => ({
      drafts: usePersonalCollection('drafts'),
      cache: useWorkspaceCatalogResourceCache(),
    }),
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
    const { result } = renderCollection([
      file('a-opened-first', 50, 100),
      file('b-opened-last', 10, 400),
      file('c-just-imported', 300, null),
      file('d-opened-between', 500, 200),
    ]);

    await waitFor(() => expect(result.current.drafts.isPending).toBe(false));
    expect(result.current.drafts.items.map(({ id }) => id)).toEqual([
      'b-opened-last',
      'c-just-imported',
      'd-opened-between',
      'a-opened-first',
    ]);
  });

  it('shows the new name of a file renamed elsewhere at once', async () => {
    const { result } = renderCollection([file('draft', 1, 1)]);
    await waitFor(() => expect(result.current.drafts.isPending).toBe(false));

    act(() => result.current.cache.showName('draft' as WorkspaceId, 'Renamed'));

    await waitFor(() =>
      expect(result.current.drafts.items.map(({ name }) => name)).toEqual([
        'Renamed',
      ]),
    );
  });
});
