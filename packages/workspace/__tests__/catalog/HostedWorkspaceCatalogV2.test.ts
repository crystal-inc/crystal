import { describe, expect, it, vi } from 'vitest';
import * as catalog from '../../src/catalog';
import type { WorkspaceId, UserId } from '../../src/catalog';
import type { ApiContractClient, WorkspaceSummary } from '@repo/api-contracts';

const sharedWorkspaceId = 'shared-without-visit' as WorkspaceId;
const userId = 'account-a' as UserId;
const summary: WorkspaceSummary = {
  id: sharedWorkspaceId,
  name: 'Shared file',
  location: { kind: 'draft', userId: 'owner' },
  sortKey: 'a',
  createdBy: 'owner',
  updatedBy: 'owner',
  createdAt: 1,
  updatedAt: 1,
  trashedAt: null,
  lastOpenedAt: null,
  thumbnail: null,
  fileAccess: 'invited-only',
  revision: 1,
  capabilities: {
    canView: true,
    canEdit: false,
    canCreateChild: false,
    canManageAccess: false,
    canTransfer: false,
    canTrash: false,
    canRestore: false,
    canExport: true,
  },
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  let identity = { userId, sessionId: 'session-a' };
  const listeners = new Set<() => void>();
  const controller = new AbortController();
  const bootstrap = vi.fn(async () => ({
    userId,
    selectedTeamId: null,
    capabilities: { catalog: 2 as const, teamsEnabled: true },
  }));
  const get = vi.fn(async () => summary);
  const list = vi.fn(async () => ({ items: [], next: null }));
  const api = {
    catalog: {
      bootstrap,
      workspaces: { get, list },
      events: vi.fn(async function* () {}),
    },
  } as unknown as Pick<ApiContractClient, 'catalog' | 'teams'>;
  const previews = {
    getManifest: vi.fn(async () => null),
    getManifests: vi.fn(async () => []),
    readAsset: vi.fn(async () => null),
    markStale: vi.fn(),
    beginGeneration: vi.fn(),
    commitGeneration: vi.fn(),
    failGeneration: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  };
  const pagePreviews = new catalog.HostedPagePreviewRepository(
    { list: vi.fn(async () => []), readAsset: vi.fn(async () => null) },
    { assertActive: () => {} },
  );
  return {
    api,
    get,
    list,
    previews,
    pagePreviews,
    bootstrap,
    controller,
    session: {
      getSnapshot: () => identity,
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    switchAccount: (next: typeof identity) => {
      identity = next;
      for (const fn of listeners) fn();
    },
  };
}

describe('HostedWorkspaceCatalogV2', () => {
  it('opens an accessible file with no Recents entry and rejects a pending read after an A→B→A switch', async () => {
    expect(catalog.createHostedWorkspaceCatalog).toBeTypeOf('function');
    const f = fixture();
    const workspace = await catalog.createHostedWorkspaceCatalog({
      ...f,
      signal: f.controller.signal,
    });
    const summaryWithoutVisit = await workspace.getWorkspace(sharedWorkspaceId);
    expect(summaryWithoutVisit?.id).toBe(sharedWorkspaceId);
    expect(f.list).not.toHaveBeenCalled();
    const pending = deferred<WorkspaceSummary>();
    f.get.mockReturnValueOnce(pending.promise);
    const read = workspace.getWorkspace(sharedWorkspaceId);
    const rejected = expect(read).rejects.toThrow();
    f.switchAccount({ userId: 'account-b' as UserId, sessionId: 'session-b' });
    f.switchAccount({ userId, sessionId: 'session-a' });
    pending.resolve(summary);
    await rejected;
    await expect(workspace.getWorkspace(sharedWorkspaceId)).rejects.toThrow();
    await workspace.destroy();
  });
  it('paginates account collections, preserves selected-team preference, and propagates offline mutations', async () => {
    const f = fixture();
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: [summary], next: 'page-2' })
      .mockResolvedValueOnce({
        items: [{ ...summary, id: 'second' }],
        next: null,
      });
    f.api.catalog.workspaces.list = list;
    const select = vi.fn(async () => ({ ok: true as const }));
    f.api.catalog.preferences = { setCurrentTeam: select };
    f.api.catalog.workspaces.rename = vi.fn(async () => {
      throw new Error('offline');
    });
    const workspace = await catalog.createHostedWorkspaceCatalog({ ...f });
    expect(await workspace.getCurrentTeam()).toBeNull();
    expect(select).not.toHaveBeenCalled();
    expect(
      (
        await workspace.listWorkspaces({ kind: 'recent', teamId: null, userId })
      ).map((item) => item.id),
    ).toEqual([sharedWorkspaceId, 'second']);
    expect(list.mock.calls[1]?.[0]).toEqual({
      query: { kind: 'recent', teamId: null },
      page: { after: 'page-2', limit: 100 },
    });
    const changed = vi.fn();
    const stop = workspace.subscribe(changed);
    await workspace.setCurrentTeam(null);
    expect(select).toHaveBeenCalledWith(
      { teamId: null },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(changed).toHaveBeenCalled();
    await expect(
      workspace.renameWorkspace({
        id: sharedWorkspaceId,
        name: 'New',
        actorId: userId,
        at: 2,
      }),
    ).rejects.toThrow('offline');
    stop();
    await workspace.destroy();
  });

  it('delivers scoped resource changes and resync, and releases the event stream on destroy', async () => {
    const f = fixture();
    const event = deferred<{
      value: { seq: number; kind: 'resync-required' };
      done: false;
    }>();
    const close = vi.fn(async () => ({
      done: true as const,
      value: undefined,
    }));
    const iterator = {
      next: vi.fn(() => event.promise),
      return: close,
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    f.api.catalog.events = vi.fn(
      async () => iterator,
    ) as unknown as typeof f.api.catalog.events;
    const workspace = await catalog.createHostedWorkspaceCatalog(f);
    const listener = vi.fn();
    workspace.subscribe(listener);
    await vi.waitFor(() => expect(iterator.next).toHaveBeenCalled());
    iterator.next.mockReturnValue(new Promise(() => {}));
    event.resolve({ value: { seq: 40, kind: 'resync-required' }, done: false });
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    await workspace.destroy();
    expect(close).toHaveBeenCalledOnce();
  });

  it('follows the event feed from the position its bootstrap read, not from the start', async () => {
    const f = fixture();
    f.bootstrap.mockResolvedValue({
      userId,
      selectedTeamId: null,
      capabilities: { catalog: 2 as const, teamsEnabled: true },
      eventSeq: 1031,
    } as Awaited<ReturnType<typeof f.bootstrap>>);
    const events = vi.fn(async function* (_input: { sinceSeq?: number }) {
      yield* [];
      await new Promise(() => {});
    });
    f.api.catalog.events = events as unknown as typeof f.api.catalog.events;
    const workspace = await catalog.createHostedWorkspaceCatalog(f);
    workspace.subscribe(() => {});
    await vi.waitFor(() => expect(events).toHaveBeenCalled());
    expect(events.mock.calls[0]![0]).toEqual({ sinceSeq: 1031 });
    await workspace.destroy();
  });

  it('replays from the start when the server reports no feed position', async () => {
    const f = fixture();
    const events = vi.fn(async function* (_input: { sinceSeq?: number }) {
      yield* [];
      await new Promise(() => {});
    });
    f.api.catalog.events = events as unknown as typeof f.api.catalog.events;
    const workspace = await catalog.createHostedWorkspaceCatalog(f);
    workspace.subscribe(() => {});
    await vi.waitFor(() => expect(events).toHaveBeenCalled());
    expect(events.mock.calls[0]![0]).toEqual({ sinceSeq: 0 });
    await workspace.destroy();
  });

  it('notifies once for a burst of stream events, not once per event', async () => {
    const f = fixture();
    const burst = Array.from({ length: 50 }, (_, index) => ({
      seq: index + 1,
      kind: 'changed' as const,
      resource: { kind: 'workspace' as const, id: 'w1' },
    }));
    f.api.catalog.events = vi.fn(async function* () {
      yield* burst;
      await new Promise(() => {});
    }) as unknown as typeof f.api.catalog.events;
    const workspace = await catalog.createHostedWorkspaceCatalog(f);
    const listener = vi.fn();
    workspace.subscribe(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(listener).toHaveBeenCalledTimes(1);
    await workspace.destroy();
  });
});

it('releases a shared feed when its synchronous first event retires the catalog', async () => {
  const f = fixture();
  const stop = vi.fn();
  const workspace = await catalog.createHostedWorkspaceCatalog({
    ...f,
    subscribeEvents: (listener) => {
      listener({ seq: 1, kind: 'resync-required' });
      return stop;
    },
  });
  const unsubscribe = workspace.subscribe(() => {
    void workspace.destroy();
  });
  // Stream events notify once per burst, after the task that delivered them.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(stop).toHaveBeenCalledOnce();
  unsubscribe();
  await workspace.destroy();
  expect(stop).toHaveBeenCalledOnce();
});

it('rolls back a failed shared-feed subscription without retaining its reader', async () => {
  const f = fixture();
  f.api.catalog.preferences = {
    setCurrentTeam: vi.fn(async () => ({ ok: true as const })),
  };
  const workspace = await catalog.createHostedWorkspaceCatalog({
    ...f,
    subscribeEvents: () => {
      throw Error('feed failed');
    },
  });
  const listener = vi.fn();
  try {
    expect(() => workspace.subscribe(listener)).toThrow('feed failed');
    await workspace.setCurrentTeam(null);
    expect(listener).not.toHaveBeenCalled();
  } finally {
    await workspace.destroy();
  }
});

it('keeps a replacement feed subscribed when teardown synchronously adds a new reader', async () => {
  const f = fixture();
  let subscribeAgain = () => {};
  const subscribeEvents = vi.fn(() => () => subscribeAgain());
  const workspace = await catalog.createHostedWorkspaceCatalog({
    ...f,
    subscribeEvents,
  });
  let stopReplacement = () => {};
  subscribeAgain = () => {
    subscribeAgain = () => {};
    stopReplacement = workspace.subscribe(() => {});
  };
  const stopFirst = workspace.subscribe(() => {});
  try {
    stopFirst();
    expect(subscribeEvents).toHaveBeenCalledTimes(2);
  } finally {
    stopReplacement();
    await workspace.destroy();
  }
});
