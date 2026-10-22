import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserId, WorkspaceCatalog } from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { WorkspaceVisitRecorder } from '@/features/workspace-catalog/lifecycle/WorkspaceVisitRecorder';

const userId = 'user-1' as UserId;

type RecordVisit = WorkspaceCatalog['recordVisit'];

function renderRecorder(recordVisit: RecordVisit, workspaceId = 'workspace-1') {
  const value = {
    catalog: { recordVisit } as unknown as WorkspaceCatalog,
    identity: { userId },
  } as WorkspaceCatalogContextValue;

  return render(
    <WorkspaceCatalogContext value={{ status: 'ready', value }}>
      <WorkspaceVisitRecorder workspaceId={workspaceId} />
    </WorkspaceCatalogContext>,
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
