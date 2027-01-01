import { cleanup, render, waitFor } from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectId,
  TeamId,
  UserId,
  WorkspaceCatalog,
  WorkspaceQuery,
  WorkspaceSummary,
} from '@repo/workspace';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { WorkspaceVisitRecorder } from '@/features/workspace-catalog/lifecycle/WorkspaceVisitRecorder';

const userId = 'user-1' as UserId;

type RecordVisit = WorkspaceCatalog['recordVisit'];

function renderRecorder(
  recordVisit: RecordVisit,
  workspaceId = 'workspace-1',
  options: {
    client?: QueryClient;
    catalog?: Partial<WorkspaceCatalog>;
  } = {},
) {
  const value = {
    catalog: { recordVisit, ...options.catalog } as unknown as WorkspaceCatalog,
    identity: { userId },
  } as WorkspaceCatalogContextValue;

  return render(
    <QueryClientProvider client={options.client ?? new QueryClient()}>
      <WorkspaceCatalogContext value={{ status: 'ready', value }}>
        <WorkspaceVisitRecorder workspaceId={workspaceId} />
      </WorkspaceCatalogContext>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WorkspaceVisitRecorder', () => {
  it('records the open workspace against the local identity', async () => {
    const recordVisit = vi.fn(async () => undefined) as unknown as RecordVisit;

    renderRecorder(recordVisit, 'workspace-7');

    await waitFor(() =>
      expect(recordVisit).toHaveBeenCalledWith(
        'workspace-7',
        userId,
        expect.any(Number),
        { signal: expect.any(AbortSignal) },
      ),
    );
  });

  it('abandons a visit that is still in flight when the editor closes', async () => {
    const persisted: string[] = [];
    let started!: () => void;
    const visitStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    let allowCommit!: () => void;
    const commitAllowed = new Promise<void>((resolve) => {
      allowCommit = resolve;
    });
    const recordVisit = vi.fn(
      async (
        workspaceId: string,
        _userId: UserId,
        _at: number,
        options?: { signal?: AbortSignal },
      ) => {
        started();
        await commitAllowed;
        options?.signal?.throwIfAborted();
        persisted.push(workspaceId);
      },
    ) as unknown as RecordVisit;

    const view = renderRecorder(recordVisit);
    await visitStarted;
    view.unmount();
    allowCommit();
    await commitAllowed;
    await Promise.resolve();

    // The catalog write outlives the component that asked for it, so the
    // signal is what stops a closed editor from still writing metadata.
    expect(persisted).toEqual([]);
  });

  it.each<WorkspaceQuery>([
    { kind: 'recent', teamId: null, userId },
    { kind: 'drafts', userId },
    { kind: 'shared-with-me', userId },
  ])(
    'brings a $kind list no screen shows up to date with the visit, and no list with another order',
    async (query) => {
      // The dashboard is not mounted while a file is open: its lists must
      // already hold the new order when it comes back, not reorder in front of
      // the user.
      const opened = new Map<string, number>([['older', 1]]);
      const listWorkspaces = async () =>
        [...opened]
          .sort(([, left], [, right]) => right - left)
          .map(
            ([id, lastOpenedAt]) =>
              ({ id, lastOpenedAt }) as unknown as WorkspaceSummary,
          );
      const recordVisit = vi.fn(
        async (workspaceId: string, _user, at: number) => {
          opened.set(workspaceId, at);
        },
      ) as unknown as RecordVisit;
      const client = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity } },
      });
      const keys = [undefined, 'scope'].map((scope) =>
        workspaceCatalogQueryKeys.collection(query, scope),
      );
      for (const queryKey of keys)
        await client.fetchQuery({ queryKey, queryFn: listWorkspaces });
      // A visit does not reorder a project's files: they are not fetched again.
      const projectKey = workspaceCatalogQueryKeys.collection({
        kind: 'project',
        teamId: 'team' as TeamId,
        projectId: 'project' as ProjectId,
      });
      const listProject = vi.fn(async () => []);
      await client.fetchQuery({ queryKey: projectKey, queryFn: listProject });
      renderRecorder(recordVisit, 'opened-now', {
        client,
        catalog: { listWorkspaces } as Partial<WorkspaceCatalog>,
      });
      for (const queryKey of keys)
        await waitFor(() =>
          expect(
            client
              .getQueryData<WorkspaceSummary[]>(queryKey)
              ?.map((workspace) => workspace.id),
          ).toEqual(['opened-now', 'older']),
        );
      expect(listProject).toHaveBeenCalledTimes(1);
    },
  );

  it('leaves a list on the screen to the catalog, which announces the visit', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity } },
    });
    const listed = (kind: 'drafts' | 'shared-with-me') => ({
      queryKey: workspaceCatalogQueryKeys.collection({ kind, userId }),
      queryFn: vi.fn(async () => []),
    });
    const shown = listed('shared-with-me');
    const unseen = listed('drafts');
    const unsubscribe = new QueryObserver(client, shown).subscribe(() => {});
    await client.fetchQuery(unseen);
    await waitFor(() =>
      expect(client.getQueryData(shown.queryKey)).toEqual([]),
    );

    renderRecorder(
      vi.fn(async () => undefined),
      'opened-now',
      { client },
    );

    await waitFor(() => expect(unseen.queryFn).toHaveBeenCalledTimes(2));
    expect(shown.queryFn).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('swallows a failed visit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = new Error('visit failed');
    const recordVisit = vi.fn(async () => {
      throw failure;
    }) as unknown as RecordVisit;

    renderRecorder(recordVisit);

    // Recording is best-effort: it must not surface as a rejection that takes
    // down the editor the workspace is open in.
    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(expect.any(String), failure),
    );
  });
});

it('does not record a retained local document in a different acquired catalog', async () => {
  const { WorkspaceDocumentBindingProvider } =
    await import('@/features/editor/core/workspace/WorkspaceDocContext');
  const { createFakeWorkspaceCatalog } = await import('../_fakeCatalog');
  const { catalog } = createFakeWorkspaceCatalog();
  const record = vi.spyOn(catalog, 'recordVisit');
  render(
    <WorkspaceCatalogContext
      value={{
        status: 'ready',
        value: {
          catalog,
          identity: await catalog.getLocalIdentity(),
          origin: {
            kind: 'local',
            accountId: 'account',
            libraryId: 'library-b',
          },
          queryOptions: {
            networkMode: 'always',
            staleTime: Infinity,
            refetchOnWindowFocus: false,
            retry: false,
          },
          mutationOptions: { networkMode: 'always', retry: false },
        },
      }}
    >
      <WorkspaceDocumentBindingProvider
        value={{
          ref: {
            workspaceId: 'same-id',
            origin: {
              kind: 'local',
              accountId: 'account',
              libraryId: 'library-a',
            },
          },
        }}
      >
        <WorkspaceVisitRecorder workspaceId='same-id' />
      </WorkspaceDocumentBindingProvider>
    </WorkspaceCatalogContext>,
  );
  await Promise.resolve();
  expect(record).not.toHaveBeenCalled();
});
