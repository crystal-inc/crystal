import userEvent from '@testing-library/user-event';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import type { WorkspaceRealtimeProviderProps } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Blob as CloneableBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as Y from 'yjs';
import {
  createBrowserAuthSession,
  type BrowserAuthSession,
} from '@/features/auth/authSession';
import { DocumentSyncProvider } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { createDocumentSyncRuntime } from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import {
  DocumentSyncCoordinator,
  type DocumentSyncReceipt,
} from '@/features/editor/core/workspace/documentSync/documentSyncCoordinator';
import {
  DocumentSyncOutbox,
  type DocumentSyncOrigin,
} from '@/features/editor/core/workspace/documentSync/outbox';
import {
  WorkspaceRealtimeProvider,
  type WorkspaceRealtimeProviderClientFactory,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';

const sessions: BrowserAuthSession[] = [];
// fake-indexeddb uses Node structuredClone, which cannot clone jsdom's Blob.
// Use the platform Blob implementation rather than replacing outbox behavior.
beforeEach(() => vi.stubGlobal('Blob', CloneableBlob));
afterEach(() => {
  cleanup();
  for (const session of sessions.splice(0)) session.invalidate();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Editor() {
  const doc = useWorkspaceDoc();
  return <header aria-label='Editor titlebar'>{doc.id}</header>;
}

async function fixture({
  awaitingAuthority = false,
  cacheKey,
  captureOrigin,
  hostedAccess = false,
  readAccess,
}: {
  awaitingAuthority?: boolean;
  cacheKey?: string;
  hostedAccess?: boolean;
  readAccess?: WorkspaceRealtimeProviderProps['readAccess'];
  captureOrigin?: (workspaceId: string) => DocumentSyncOrigin;
} = {}) {
  let userId = 'account-a';
  const session = createBrowserAuthSession({
    baseUrl: 'https://server',
    fetch: vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            principal: {
              userId,
              sessionId: `session-${userId}`,
              email: 'a@example.test',
              roles: ['user'],
            },
            csrfToken: 'proof',
            expiresAt: Date.now() + 3600_000,
            refreshAfter: Date.now() + 3500_000,
            providers: [],
          }),
        ),
    ),
  });
  await session.bootstrap();
  sessions.push(session);
  const doc = await WorkspaceDoc.open({
    cacheKey,
    workspaceId: `local-draft-${crypto.randomUUID()}`,
    onFreshDocument: awaitingAuthority
      ? async () => 'await-authority'
      : undefined,
  });
  const capture = vi.spyOn(doc, 'captureSnapshot');
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const probe = vi.fn(
    async (): Promise<{ status: 'existing' | 'missing' }> => ({
      status: 'existing',
    }),
  );
  const commit = vi.fn(
    async (
      record: Awaited<ReturnType<typeof outbox.freezeSeed>>,
    ): Promise<DocumentSyncReceipt> => ({
      documentId: record.workspaceId,
      generation: 1,
      snapshotDigest: record.sha256,
    }),
  );
  const upload = vi.fn(async () => ({ uploadId: 'ticket' }));
  const createTicket = vi.fn(
    async (_record: Awaited<ReturnType<typeof outbox.freezeSeed>>) => ({
      uploadId: 'ticket',
      url: 'https://server/rpc/uploads/ticket',
    }),
  );
  const start = vi.fn(async () => undefined);
  const createClient = vi.fn<WorkspaceRealtimeProviderClientFactory>(() => ({
    start,
    dispose: vi.fn(async () => undefined),
    retryConnection: vi.fn(async () => undefined),
  }));
  let firstOpen = true;
  const openDocument = async () => {
    if (firstOpen) {
      firstOpen = false;
      return doc;
    }
    const reopened = await WorkspaceDoc.open({
      workspaceId: doc.id,
      cacheKey: doc.cacheKey,
    });
    return reopened;
  };
  const authorizeRecovery = vi.fn(
    async (_record: Awaited<ReturnType<typeof outbox.freezeSeed>>) => undefined,
  );
  const createDocumentSync = vi.fn(() =>
    createDocumentSyncRuntime({
      session,
      probe,
      captureOrigin,
      createCoordinator: (onReceipt, onBlocked) =>
        new DocumentSyncCoordinator({
          outbox,
          transport: { upload },
          commit,
          onReceipt,
          onBlocked,
          authorizeRecovery,
          getAccountId: () => {
            const snapshot = session.getSnapshot();
            return snapshot.status === 'authenticated'
              ? snapshot.principal.userId
              : null;
          },
          createTicket,
        }),
    }),
  );
  function App({ editor = true }: { editor?: boolean }) {
    return (
      <>
        <Toaster />
        <DocumentSyncProvider
          session={session}
          createDocumentSync={createDocumentSync}
        >
          {editor ? (
            <WorkspaceRealtimeProvider
              documentId={doc.id}
              cacheKey={cacheKey}
              readAccess={
                readAccess ??
                (hostedAccess
                  ? async () => ({
                      authorizationVersion: 'live-resource',
                      capabilities: { canView: true, canEdit: true },
                    })
                  : undefined)
              }
              endpoint='wss://server'
              webSocketProtocols={['crystal-workspace-v2', 'proof']}
              openDocument={openDocument}
              createClient={createClient}
            >
              <Editor />
            </WorkspaceRealtimeProvider>
          ) : (
            <main>Dashboard</main>
          )}
        </DocumentSyncProvider>
      </>
    );
  }
  return {
    App,
    doc,
    capture,
    probe,
    commit,
    upload,
    start,
    outbox,
    session,
    createDocumentSync,
    createClient,
    authorizeRecovery,
    createTicket,
    switchAccount: async () => {
      userId = 'account-b';
      await session.refresh();
    },
  };
}

it('retrying this workspace cannot attribute another workspace unreadable blob to its status', async () => {
  const f = await fixture();
  const foreign = await f.outbox.freezeSeed({
    accountId: 'account-a',
    workspaceId: 'foreign-unreadable',
    bytes: new Uint8Array([1]),
  });
  const failure = new DOMException(
    'The object can not be found here.',
    'NotFoundError',
  );
  const get = f.outbox.get.bind(f.outbox);
  vi.spyOn(f.outbox, 'get').mockImplementation((id) =>
    id === foreign.operationId ? Promise.reject(failure) : get(id),
  );
  const view = render(<f.App />);
  try {
    await screen.findByLabelText('Editor titlebar');
    await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
    const runtime = f.createDocumentSync.mock.results[0]!.value;
    await act(async () => {
      await expect(runtime.retryWorkspace!(f.doc.id)).resolves.toBeUndefined();
    });
    expect(runtime.getStatus!(f.doc.id)).toEqual({
      status: 'synced',
      error: null,
    });
    await expect(runtime.waitForReady(f.doc.id)).resolves.toBeUndefined();
    expect(await f.outbox.listEntries('account-a')).toMatchObject([
      { workspaceId: 'foreign-unreadable', operationId: foreign.operationId },
    ]);
  } finally {
    view.unmount();
  }
});

it('retrying an own unreadable seed keeps its error visible and its bytes retained', async () => {
  const f = await fixture();
  const own = await f.outbox.freezeSeed({
    accountId: 'account-a',
    workspaceId: f.doc.id,
    bytes: new Uint8Array([1]),
  });
  const failure = new DOMException(
    'The object can not be found here.',
    'NotFoundError',
  );
  const get = f.outbox.get.bind(f.outbox);
  vi.spyOn(f.outbox, 'get').mockImplementation((id) =>
    id === own.operationId ? Promise.reject(failure) : get(id),
  );
  const view = render(<f.App />);
  try {
    await screen.findByLabelText('Editor titlebar');
    const runtime = f.createDocumentSync.mock.results[0]!.value;
    await act(async () => {
      await expect(runtime.retryWorkspace!(f.doc.id)).rejects.toBe(failure);
    });
    expect(runtime.getStatus!(f.doc.id)).toEqual({
      status: 'unsynced',
      error: failure.message,
    });
    expect(f.start).not.toHaveBeenCalled();
    expect(await f.outbox.listEntries('account-a')).toMatchObject([
      { workspaceId: f.doc.id, operationId: own.operationId },
    ]);
    expect(await get(own.operationId)).toMatchObject(own);
  } finally {
    view.unmount();
  }
});

it.each(['live', 'restored'] as const)(
  'keeps one %s update identity across route remount and releases outgoing readiness after its receipt',
  async (mode) => {
    const f = await fixture();
    let finish!: () => void;
    f.upload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ uploadId: 'ticket' });
        }),
    );
    const bytes = new Uint8Array([1, 2]);
    const input = {
      workspaceId: f.doc.id,
      generation: 1,
      updateId: 'original-id',
      bytes,
    };
    const receipt = {
      generation: 1,
      updateId: 'original-id',
      serverSeq: 2,
      stateHash: `sha256:${'a'.repeat(64)}`,
    };
    f.commit.mockResolvedValue(receipt);
    if (mode === 'restored')
      await f.outbox.freezeUpdate({ ...input, accountId: 'account-a' });
    const view = render(<f.App />);
    await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
    const runtime = f.createDocumentSync.mock.results[0]!.value;
    const completion =
      mode === 'live' ? runtime.enqueueLargeUpdate(input) : Promise.resolve();
    await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
    view.rerender(<f.App editor={false} />);
    await screen.findByText('Dashboard');
    view.rerender(<f.App />);
    await screen.findByRole('banner', { name: 'Editor titlebar' });
    await waitFor(() => expect(f.createClient).toHaveBeenCalledTimes(2));
    const ready = f.createClient.mock.calls[1]![0].waitForPendingUpdates!(
      new AbortController().signal,
    );
    let settled = false;
    void ready.then(() => {
      settled = true;
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(settled).toBe(false);
    expect(
      (await f.outbox.list('account-a')).map((record) => record.updateId),
    ).toEqual(['original-id']);
    await act(async () => finish());
    await completion;
    await ready;
    expect(f.upload).toHaveBeenCalledTimes(1);
    expect(f.commit).toHaveBeenCalledTimes(1);
    expect(await f.outbox.list('account-a')).toHaveLength(0);
  },
);

it('unregisters aborted route waiters without cancelling the durable upload', async () => {
  const f = await fixture();
  let finish!: () => void;
  f.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ uploadId: 'ticket' });
      }),
  );
  f.commit.mockResolvedValue({
    generation: 1,
    updateId: 'original-id',
    serverSeq: 2,
    stateHash: `sha256:${'a'.repeat(64)}`,
  });
  render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  const completion = runtime.enqueueLargeUpdate({
    workspaceId: f.doc.id,
    generation: 1,
    updateId: 'original-id',
    bytes: new Uint8Array([1, 2]),
  });
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const ready = runtime.waitForPendingUpdates(f.doc.id, controller.signal);
    const rejected = expect(ready).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await rejected;
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  }
  expect(f.upload).toHaveBeenCalledTimes(1);
  expect(await f.outbox.list('account-a')).toHaveLength(1);
  expect(f.commit).not.toHaveBeenCalled();
  const finalController = new AbortController();
  const remove = vi.spyOn(finalController.signal, 'removeEventListener');
  const ready = runtime.waitForPendingUpdates(f.doc.id, finalController.signal);
  await act(async () => finish());
  await completion;
  await ready;
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  expect(f.upload).toHaveBeenCalledTimes(1);
  expect(await f.outbox.list('account-a')).toHaveLength(0);
});

it('opens the local editor during an unresolved probe without capturing or starting realtime', async () => {
  const f = await fixture();
  f.probe.mockImplementation(() => new Promise(() => undefined));
  render(<f.App />);
  expect(
    await screen.findByRole('banner', { name: 'Editor titlebar' }),
  ).toBeTruthy();
  await waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  expect(f.capture).not.toHaveBeenCalled();
  expect(f.start).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('connects an existing server document without capturing its snapshot', async () => {
  const f = await fixture();
  render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.capture).not.toHaveBeenCalled();
  expect(f.upload).not.toHaveBeenCalled();
});

it('keeps a frozen seed uploading across dashboard navigation and starts realtime only after commit', async () => {
  const f = await fixture();
  f.probe.mockResolvedValue({ status: 'missing' });
  let finish!: () => void;
  f.upload.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ uploadId: 'ticket' });
      }),
  );
  const view = render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  const [seed] = await f.outbox.list('account-a');
  expect(seed?.bytes.length).toBeGreaterThan(0);
  f.doc.ydoc.getMap('meta').set('text', 'Edited after freezing');
  expect((await f.outbox.list('account-a'))[0]?.bytes).toEqual(seed?.bytes);
  view.rerender(<f.App editor={false} />);
  expect(await screen.findByText('Dashboard')).toBeTruthy();
  await act(async () => finish());
  await waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  expect(f.start).not.toHaveBeenCalled();
  view.rerender(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.createDocumentSync).toHaveBeenCalledOnce();
  expect(f.probe).toHaveBeenCalledOnce();
  expect(f.capture).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('waits for a missing document to be seeded before releasing agent creation', async () => {
  const f = await fixture();
  f.probe.mockResolvedValue({ status: 'missing' });
  let finish!: () => void;
  f.upload.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ uploadId: 'ticket' });
      }),
  );
  render(<f.App />);
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  let ready = false;
  const waiting = runtime.waitForReady(f.doc.id).then(() => {
    ready = true;
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(ready).toBe(false);
  await act(async () => finish());
  await waiting;
  expect(ready).toBe(true);
  expect(f.commit).toHaveBeenCalledOnce();
});

it('renders offline and connects on recovery without losing local edits', async () => {
  const f = await fixture();
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  f.doc.ydoc.getMap('meta').set('text', 'Local change');
  expect(f.probe).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.doc.ydoc.getMap('meta').get('text')).toBe('Local change');
});

it('pauses revoked authentication with frozen bytes intact and no sync alert', async () => {
  const f = await fixture();
  f.probe.mockResolvedValue({ status: 'missing' });
  f.upload.mockRejectedValue(
    Object.assign(new Error('Revoked'), { status: 401 }),
  );
  render(<f.App />);
  await waitFor(() =>
    expect(f.session.getSnapshot().status).toBe('unauthenticated'),
  );
  expect(await f.outbox.list('account-a')).toHaveLength(1);
  expect(f.commit).not.toHaveBeenCalled();
  expect(f.start).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  f.upload.mockResolvedValue({ uploadId: 'ticket' });
  await act(async () => f.session.bootstrap());
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  await waitFor(async () =>
    expect(await f.outbox.list('account-a')).toHaveLength(0),
  );
});

it('does not commit an old account upload after switching accounts', async () => {
  const f = await fixture();
  f.probe.mockResolvedValue({ status: 'missing' });
  let finish!: () => void;
  f.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ uploadId: 'ticket' });
      }),
  );
  const view = render(<f.App />);
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  view.rerender(<f.App editor={false} />);
  await act(async () => f.switchAccount());
  await act(async () => finish());
  expect(await f.outbox.list('account-a')).toHaveLength(1);
  expect(await f.outbox.list('account-b')).toHaveLength(0);
  expect(f.commit).not.toHaveBeenCalled();
});

it('reads persisted local edits when navigation closes the editor before a missing probe returns', async () => {
  const f = await fixture();
  let finishProbe!: () => void;
  f.probe.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishProbe = () => resolve({ status: 'missing' });
      }),
  );
  f.upload.mockImplementation(() => new Promise(() => undefined));
  const view = render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  f.doc.ydoc.getMap('meta').set('text', 'Written before navigation');
  const destroy = vi.spyOn(f.doc, 'destroy');
  view.rerender(<f.App editor={false} />);
  await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
  await act(async () => finishProbe());
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  const [seed] = await f.outbox.list('account-a');
  const saved = new Y.Doc();
  Y.applyUpdate(saved, seed!.bytes);
  expect(saved.getMap('meta').get('text')).toBe('Written before navigation');
  saved.destroy();
  // WorkspaceDoc.open may reacquire the same pooled document instance.
  expect(f.capture).toHaveBeenCalledOnce();
  expect(f.start).not.toHaveBeenCalled();
});

it('reopens the losing local seed after a lost existing response and releases it for state-vector reconciliation', async () => {
  const f = await fixture();
  const canonical = new Y.Doc();
  Y.applyUpdate(canonical, f.doc.captureSnapshot().update);
  canonical.getMap('meta').set('remote', 'Winner edit');
  f.doc.ydoc.getMap('meta').set('local', 'Losing seed edit');
  const seed = await f.outbox.freezeSeed({
    accountId: 'account-a',
    workspaceId: f.doc.id,
    bytes: f.doc.captureSnapshot().update,
  });
  const outcome = {
    status: 'existing' as const,
    documentId: f.doc.id,
    generation: 1,
    snapshotDigest: `sha256:${'a'.repeat(64)}`,
    requestDigest: `sha256:${seed.sha256}`,
  };
  f.commit.mockRejectedValue(new Error('Lost response'));
  const first = render(<f.App />);
  await waitFor(() => expect(f.commit).toHaveBeenCalled());
  expect(f.start).not.toHaveBeenCalled();
  f.doc.ydoc.getMap('meta').set('later', 'After seed freeze');
  first.unmount();
  f.commit.mockResolvedValue(outcome);
  // A fresh provider/runtime resumes the durable operation and opens local storage.
  const second = render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.createDocumentSync).toHaveBeenCalledTimes(2);
  expect(f.upload).toHaveBeenCalledOnce();
  expect(await f.outbox.list('account-a')).toHaveLength(0);
  const reopened = f.createClient.mock.calls.at(-1)![0].document;
  expect(reopened.id).toBe(seed.workspaceId);
  expect(reopened.ydoc.getMap('meta').toJSON()).toMatchObject({
    local: 'Losing seed edit',
    later: 'After seed freeze',
  });
  // The seed outcome has not marked these bytes server-persisted or overwritten
  // them. The existing realtime state-vector exchange can deliver both sides.
  const localDelta = Y.encodeStateAsUpdate(
    reopened.ydoc,
    Y.encodeStateVector(canonical),
  );
  const remoteDelta = Y.encodeStateAsUpdate(
    canonical,
    Y.encodeStateVector(reopened.ydoc),
  );
  Y.applyUpdate(canonical, localDelta);
  Y.applyUpdate(reopened.ydoc, remoteDelta);
  expect(canonical.getMap('meta').toJSON()).toMatchObject({
    remote: 'Winner edit',
    local: 'Losing seed edit',
    later: 'After seed freeze',
  });
  expect(reopened.ydoc.getMap('meta').toJSON()).toEqual(
    canonical.getMap('meta').toJSON(),
  );
  second.unmount();
  canonical.destroy();
});

it('retries a failed transfer using the same frozen bytes without interrupting the editor', async () => {
  const f = await fixture();
  f.probe.mockResolvedValue({ status: 'missing' });
  f.upload.mockRejectedValueOnce(new TypeError('Network unavailable'));
  render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.upload).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.capture).toHaveBeenCalledOnce();
  expect(f.probe).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the resumed seed receipt authoritative when preparation persistence crosses navigation', async () => {
  const f = await fixture();
  const frozen = await f.outbox.freezeSeed({
    accountId: 'account-a',
    workspaceId: f.doc.id,
    bytes: f.doc.captureSnapshot().update,
  });
  f.capture.mockClear();
  f.doc.ydoc.getMap('meta').set('text', 'Newer than the frozen seed');
  f.probe.mockResolvedValue({ status: 'missing' });
  let completeUpload!: () => void;
  f.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        completeUpload = () => resolve({ uploadId: 'ticket' });
      }),
  );
  let releasePersistence!: () => void;
  const persistenceGate = new Promise<void>((resolve) => {
    releasePersistence = resolve;
  });
  const persist = f.outbox.freezeSeed.bind(f.outbox);
  const freeze = vi
    .spyOn(f.outbox, 'freezeSeed')
    .mockImplementation(async (seed) => {
      await persistenceGate;
      return persist(seed);
    });
  f.commit.mockImplementation(async (record) => {
    if (record.operationId !== frozen.operationId)
      throw Object.assign(new Error('Duplicate seed'), { status: 409 });
    return {
      documentId: record.workspaceId,
      generation: 1,
      snapshotDigest: record.sha256,
    };
  });
  const view = render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  view.rerender(<f.App editor={false} />);
  await act(async () => completeUpload());
  await waitFor(async () =>
    expect(await f.outbox.get(frozen.operationId)).toBeNull(),
  );
  await act(async () => {
    releasePersistence();
    await Promise.all(freeze.mock.results.map((result) => result.value));
  });
  expect(f.capture).not.toHaveBeenCalled();
  expect(freeze).not.toHaveBeenCalled();
  expect(await f.outbox.list('account-a')).toHaveLength(0);
  view.rerender(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.upload).toHaveBeenCalledOnce();
});

it('does not replace a completed receipt with a stale pending-seed lookup result', async () => {
  const f = await fixture();
  const frozen = await f.outbox.freezeSeed({
    accountId: 'account-a',
    workspaceId: f.doc.id,
    bytes: f.doc.captureSnapshot().update,
  });
  f.capture.mockClear();
  let finishLookup!: () => void;
  const hasSeed = f.outbox.hasSeed.bind(f.outbox);
  vi.spyOn(f.outbox, 'hasSeed').mockImplementation(async (...args) => {
    const result = await hasSeed(...args);
    await new Promise<void>((resolve) => {
      finishLookup = resolve;
    });
    return result;
  });
  let completeUpload!: () => void;
  f.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        completeUpload = () => resolve({ uploadId: 'ticket' });
      }),
  );
  const view = render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(finishLookup).toBeTypeOf('function'));
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  view.rerender(<f.App editor={false} />);
  await act(async () => completeUpload());
  await waitFor(async () =>
    expect(await f.outbox.get(frozen.operationId)).toBeNull(),
  );
  await act(async () => finishLookup());
  view.rerender(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(f.capture).not.toHaveBeenCalled();
  expect(f.probe).not.toHaveBeenCalled();
  expect(await f.outbox.list('account-a')).toHaveLength(0);
});

it('seeds a document awaiting authority only after the server reports it missing', async () => {
  const f = await fixture({ awaitingAuthority: true });
  expect(f.doc.isAwaitingAuthority()).toBe(true);
  f.probe.mockResolvedValue({ status: 'missing' });
  f.upload.mockImplementation(() => new Promise(() => undefined));
  const complete = vi.spyOn(f.doc, 'completeFreshHydration');
  render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  expect(complete).toHaveBeenCalledWith('seed');
  expect(complete.mock.invocationCallOrder[0]!).toBeLessThan(
    f.capture.mock.invocationCallOrder[0]!,
  );
  const [seed] = await f.outbox.list('account-a');
  const seeded = await WorkspaceTesting.openFromUpdate(
    { workspaceId: f.doc.id },
    seed!.bytes,
  );
  expect(seeded.getPages()).toHaveLength(1);
  await seeded.destroy();
});

it('freezes the seed origin before a delayed probe can observe a replacement link', async () => {
  let linkId = 'first-link';
  const f = await fixture({
    captureOrigin: () => ({
      endpoint: 'https://server/',
      sessionId: 'session-account-a',
      linkId,
    }),
  });
  let finish!: (result: { status: 'missing' }) => void;
  f.probe.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<f.App />);
  await waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  linkId = 'replacement-link';
  await act(async () => finish({ status: 'missing' }));
  await waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  expect(f.commit.mock.calls[0]?.[0].origin?.linkId).toBe('first-link');
  view.unmount();
});

it('retains the acquired document origin for small edits and recovers its exact identity after leaving the editor', async () => {
  let linkId = 'original-link';
  const f = await fixture({
    captureOrigin: () => ({
      endpoint: 'https://server/',
      sessionId: 'session-account-a',
      linkId,
    }),
  });
  const view = render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  const input = {
    workspaceId: f.doc.id,
    generation: 2,
    updateId: 'frozen-small',
    bytes: new Uint8Array([2, 4]),
  };
  linkId = 'replacement-link';
  await act(async () => {
    await runtime.freezeRealtimeUpdate?.(f.doc, input);
  });
  expect(runtime.getStatus!(f.doc.id)).toMatchObject({
    status: 'unsynced',
    error: null,
  });
  expect(screen.queryByText('Unsynced changes.')).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Check access and retry sync' }),
  ).toBeNull();
  const entries = await f.outbox.listEntries('account-a');
  const original = await f.outbox.get(entries[0]!.operationId);
  expect(original).toMatchObject({
    ...input,
    origin: {
      linkId: 'original-link',
      sessionId: 'session-account-a',
      endpoint: 'https://server/',
    },
  });
  expect(f.commit).not.toHaveBeenCalled();
  f.commit.mockImplementation(async (record) => ({
    generation: record.generation!,
    updateId: record.updateId!,
    serverSeq: 1,
    stateHash: `sha256:${'a'.repeat(64)}`,
  }));
  view.rerender(<f.App editor={false} />);
  await waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  expect(f.commit.mock.calls[0]![0]).toMatchObject({
    ...input,
    operationId: original!.operationId,
    origin: original!.origin,
  });
  await waitFor(async () =>
    expect(await f.outbox.listEntries('account-a')).toEqual([]),
  );
});

it('new frozen realtime bytes do not deadlock the older recovery readiness gate', async () => {
  const f = await fixture();
  render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  await runtime.freezeRealtimeUpdate?.(f.doc, {
    workspaceId: f.doc.id,
    generation: 2,
    updateId: 'new-live',
    bytes: new Uint8Array([3]),
  });
  await expect(
    runtime.waitForPendingUpdates(f.doc.id, new AbortController().signal),
  ).resolves.toBeUndefined();
  expect(await f.outbox.listEntries('account-a')).toHaveLength(1);
});

it('seeds a server-confirmed missing document before exposing a hosted editor with initial View authority', async () => {
  const f = await fixture({ awaitingAuthority: true, hostedAccess: true });
  f.probe.mockResolvedValue({ status: 'missing' });
  render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  expect(
    await screen.findByRole('banner', { name: 'Editor titlebar' }),
  ).toBeTruthy();
  expect(f.doc.isAwaitingAuthority()).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps status unsynced after the first receipt while a second small update is still freezing or retained', async () => {
  const f = await fixture();
  render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  const first = {
    workspaceId: f.doc.id,
    generation: 2,
    updateId: 'first-small',
    bytes: new Uint8Array([1]),
  };
  const second = {
    ...first,
    updateId: 'second-small',
    bytes: new Uint8Array([2]),
  };
  await runtime.freezeRealtimeUpdate!(f.doc, first);
  let release!: () => void;
  const freeze = f.outbox.freezeUpdate.bind(f.outbox);
  vi.spyOn(f.outbox, 'freezeUpdate').mockImplementationOnce(async (input) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return freeze(input);
  });
  const pending = runtime.freezeRealtimeUpdate!(f.doc, second);
  await waitFor(() => expect(release).toBeTypeOf('function'));
  await act(async () => {
    await runtime.acknowledgeRealtimeUpdate!(f.doc, first, {
      generation: 2,
      updateId: first.updateId,
      serverSeq: 1,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
  });
  await waitFor(() =>
    expect(runtime.getStatus!(f.doc.id).status).toBe('unsynced'),
  );
  release();
  await pending;
  expect(runtime.getStatus!(f.doc.id).status).toBe('unsynced');
  expect(await f.outbox.listEntries('account-a')).toHaveLength(1);
  await act(async () => {
    await runtime.acknowledgeRealtimeUpdate!(f.doc, second, {
      generation: 2,
      updateId: second.updateId,
      serverSeq: 2,
      stateHash: `sha256:${'b'.repeat(64)}`,
    });
  });
  await waitFor(() =>
    expect(runtime.getStatus!(f.doc.id).status).toBe('synced'),
  );
});

it('removes revoked private content while explicit recovery keeps and rechecks the original saved operation', async () => {
  let linkId = 'original-link';
  const readAccess = vi.fn(async () => ({
    authorizationVersion: 'live',
    capabilities: { canView: true, canEdit: true },
  }));
  const f = await fixture({
    readAccess,
    captureOrigin: () => ({
      endpoint: 'https://server/',
      sessionId: 'session-account-a',
      linkId,
    }),
  });
  f.commit.mockRejectedValue(
    Object.assign(new Error('Access revoked'), { status: 403 }),
  );
  render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  const input = {
    workspaceId: f.doc.id,
    generation: 2,
    updateId: 'retained-after-revoke',
    bytes: new Uint8Array([3, 2, 1]),
  };
  await act(async () => {
    await runtime.freezeRealtimeUpdate!(f.doc, input);
  });
  const original = (await f.outbox.list('account-a'))[0]!;
  linkId = 'replacement-link';
  readAccess.mockResolvedValue({
    authorizationVersion: 'revoked',
    capabilities: { canView: false, canEdit: false },
  });
  await act(async () => {
    await f.createClient.mock.calls[0]![0].refreshAccess!();
  });
  await waitFor(() =>
    expect(
      screen.queryByRole('banner', { name: 'Editor titlebar' }),
    ).toBeNull(),
  );
  await waitFor(() => expect(f.commit).toHaveBeenCalledOnce());
  const retry = await screen.findByRole('button', {
    name: 'Check access and retry sync',
  });
  expect(screen.queryByText('Unsynced changes.')).toBeNull();
  f.authorizeRecovery.mockRejectedValueOnce(
    Object.assign(new Error('Still no edit access'), { status: 403 }),
  );
  const user = userEvent.setup();
  await user.click(retry);
  expect(await screen.findByText('Still no edit access')).toBeTruthy();
  expect(await f.outbox.get(original.operationId)).toMatchObject({
    ...input,
    origin: original.origin,
    operationId: original.operationId,
  });
  expect(f.commit).toHaveBeenCalledOnce();
  f.commit.mockImplementation(async (record) => ({
    generation: record.generation!,
    updateId: record.updateId!,
    serverSeq: 1,
    stateHash: `sha256:${'a'.repeat(64)}`,
  }));
  await user.click(
    screen.getByRole('button', { name: 'Check access and retry sync' }),
  );
  await waitFor(async () =>
    expect(await f.outbox.get(original.operationId)).toBeNull(),
  );
  expect(
    f.authorizeRecovery.mock.calls.every(
      ([record]) =>
        record.origin?.linkId === 'original-link' &&
        record.operationId === original.operationId,
    ),
  ).toBe(true);
  expect(f.commit.mock.calls[1]![0]).toMatchObject({
    bytes: original.bytes,
    updateId: original.updateId,
    origin: original.origin,
  });
  expect(screen.queryByRole('banner', { name: 'Editor titlebar' })).toBeNull();
});

it('does not mark an in-progress durable capture synced when explicit retry finds no frozen record yet', async () => {
  const f = await fixture();
  render(<f.App />);
  await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
  const runtime = f.createDocumentSync.mock.results[0]!.value;
  const freeze = f.outbox.freezeUpdate.bind(f.outbox);
  let release!: () => void;
  vi.spyOn(f.outbox, 'freezeUpdate').mockImplementationOnce(async (input) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return freeze(input);
  });
  const saving = runtime.freezeRealtimeUpdate!(f.doc, {
    workspaceId: f.doc.id,
    generation: 2,
    updateId: 'pending-capture',
    bytes: new Uint8Array([1]),
  });
  await waitFor(() => expect(release).toBeTypeOf('function'));
  await runtime.retryWorkspace!(f.doc.id);
  const status = runtime.getStatus!(f.doc.id).status;
  release();
  await saving;
  expect(status).toBe('unsynced');
});

it('reopens only the original bound hosted cache after navigation and a replacement-link probe', async () => {
  let linkId = 'original-link';
  const f = await fixture({
    cacheKey: 'original-cache',
    captureOrigin: () => ({
      endpoint: 'https://server/',
      sessionId: 'session-account-a',
      linkId,
    }),
  });
  let finish!: () => void;
  f.probe.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ status: 'missing' });
      }),
  );
  f.upload.mockImplementation(() => new Promise(() => undefined));
  const view = render(<f.App />);
  await screen.findByRole('banner', { name: 'Editor titlebar' });
  await waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  f.doc.ydoc.getMap('meta').set('original-cache-edit', 'original');
  view.rerender(<f.App editor={false} />);
  await waitFor(() => expect(f.doc.ydoc.isDestroyed).toBe(true));
  const replacement = await WorkspaceDoc.open({
    workspaceId: f.doc.id,
    cacheKey: 'replacement-cache',
  });
  replacement.ydoc.getMap('meta').set('replacement-cache-edit', 'replacement');
  const unbound = await WorkspaceDoc.open({ workspaceId: f.doc.id });
  unbound.ydoc.getMap('meta').set('unbound-cache-edit', 'unbound');
  linkId = 'replacement-link';
  await act(async () => finish());
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  const [seed] = await f.outbox.list('account-a');
  const captured = new Y.Doc();
  Y.applyUpdate(captured, seed!.bytes);
  expect(captured.getMap('meta').toJSON()).toMatchObject({
    'original-cache-edit': 'original',
  });
  expect(captured.getMap('meta').has('replacement-cache-edit')).toBe(false);
  expect(captured.getMap('meta').has('unbound-cache-edit')).toBe(false);
  expect(seed!.origin?.linkId).toBe('original-link');
  captured.destroy();
  await replacement.destroy();
  await unbound.destroy();
  view.unmount();
});

it('waits for original acquisition provenance before seeding a hosted missing document from persistence', async () => {
  const f = await fixture({
    cacheKey: 'verified-acquisition',
    captureOrigin: () => ({
      endpoint: 'https://server/',
      sessionId: 'session-account-a',
      linkId: 'original',
    }),
  });
  f.doc.ydoc.getMap('meta').set('bound', 'original');
  const unbound = await WorkspaceDoc.open({ workspaceId: f.doc.id });
  unbound.ydoc.getMap('meta').set('unbound', 'must not adopt');
  f.probe.mockResolvedValue({ status: 'missing' });
  f.upload.mockImplementation(() => new Promise(() => undefined));
  const runtime = f.createDocumentSync();
  const stop = runtime.start();
  const ready = runtime.waitForReady(f.doc.id).catch(() => undefined);
  await waitFor(() => expect(f.probe).toHaveBeenCalledOnce());
  expect(await f.outbox.list('account-a')).toEqual([]);
  expect(f.upload).not.toHaveBeenCalled();
  const detach = runtime.ensureConnected(f.doc, () => {});
  await waitFor(() => expect(f.upload).toHaveBeenCalledOnce());
  const [seed] = await f.outbox.list('account-a');
  const captured = new Y.Doc();
  Y.applyUpdate(captured, seed!.bytes);
  expect(captured.getMap('meta').get('bound')).toBe('original');
  expect(captured.getMap('meta').has('unbound')).toBe(false);
  captured.destroy();
  detach();
  stop();
  await ready;
  await f.doc.destroy();
  await unbound.destroy();
});

it.each(['session', 'link', 'endpoint'] as const)(
  'R169 current acquired client becomes outgoing-ready while retained %s source stays blocked',
  async (changed) => {
    const current = {
      endpoint: 'https://server/',
      sessionId: 'session-account-a',
      linkId: 'current-link',
    };
    const old = {
      ...current,
      ...(changed === 'session'
        ? { sessionId: 'retired-session' }
        : changed === 'link'
          ? { linkId: 'retired-link' }
          : { endpoint: 'https://retired.test/' }),
    };
    const f = await fixture({
      captureOrigin: () => current,
      hostedAccess: true,
    });
    const originals = [];
    for (const updateId of ['old-first', 'old-second'])
      originals.push(
        await f.outbox.freezeUpdate({
          accountId: 'account-a',
          workspaceId: f.doc.id,
          generation: 1,
          updateId,
          bytes: new Uint8Array([updateId === 'old-first' ? 1 : 2]),
          origin: old,
        }),
      );
    for (let i = 0; i < originals.length; i++)
      originals[i] = (await f.outbox.get(originals[i]!.operationId))!;
    const originalSchedule = await f.outbox.listEntries('account-a');
    const denied = Object.assign(
      new Error('Original source no longer has edit authority'),
      { status: 403, code: 'LOCAL_DOCUMENT_ACCESS_DENIED' },
    );
    f.createTicket.mockRejectedValue(denied);
    f.createClient.mockImplementation((options) => ({
      start: async () => {
        options.head.publishApplied({
          generation: 1,
          serverSequence: 4,
          stateHash: `sha256:${'a'.repeat(64)}`,
        });
        await f.start();
      },
      dispose: async () => undefined,
      retryConnection: async () => undefined,
    }));
    const view = render(<f.App />);
    const controller = new AbortController();
    const broadController = new AbortController();
    try {
      await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
      await screen.findByRole('banner', { name: 'Editor titlebar' });
      await waitFor(() => expect(f.createTicket).toHaveBeenCalledOnce());
      const runtime = f.createDocumentSync.mock.results[0]!.value;
      const held = {
        workspaceId: f.doc.id,
        generation: 1,
        updateId: 'fresh-current',
        bytes: Y.encodeStateAsUpdate(f.doc.ydoc),
      };
      await act(async () => {
        await runtime.freezeRealtimeUpdate!(f.doc, held);
      });
      const fresh = (await f.outbox.list('account-a')).find(
        (record) => record.updateId === held.updateId,
      )!;
      expect(fresh.origin).toEqual(current);
      expect(fresh.bytes).toEqual(held.bytes);
      for (const original of originals)
        expect(await f.outbox.get(original.operationId)).toEqual(original);
      expect((await f.outbox.listEntries('account-a')).slice(0, 2)).toEqual(
        originalSchedule,
      );
      expect(
        f.createTicket.mock.calls.map(([record]) => record.updateId),
      ).toEqual(['old-first']);
      let broadSettled = false;
      const broad = runtime
        .waitForPendingUpdates(f.doc.id, broadController.signal)
        .then(
          () => {
            broadSettled = true;
          },
          () => undefined,
        );
      let currentSettled = false;
      const ready = f.createClient.mock.calls[0]![0].waitForPendingUpdates!(
        controller.signal,
      ).then(
        () => {
          currentSettled = true;
        },
        () => undefined,
      );
      await waitFor(() => expect(currentSettled).toBe(true), { timeout: 150 });
      expect(broadSettled).toBe(false);
      expect(runtime.getStatus!(f.doc.id).status).toBe('unsynced');
      await runtime.acknowledgeRealtimeUpdate!(f.doc, held, {
        generation: 1,
        updateId: held.updateId,
        serverSeq: 5,
        stateHash: `sha256:${'b'.repeat(64)}`,
      });
      expect(await f.outbox.get(fresh.operationId)).toBeNull();
      for (const original of originals)
        expect(await f.outbox.get(original.operationId)).toEqual(original);
      expect(await f.outbox.listEntries('account-a')).toEqual(originalSchedule);
      broadController.abort();
      await broad;
      await ready;
    } finally {
      controller.abort();
      broadController.abort();
      view.unmount();
    }
  },
);

it('R169 matching acquired source and legacy two-argument readiness both remain fenced by original FIFO', async () => {
  const origin = {
    endpoint: 'https://server/',
    sessionId: 'session-account-a',
    linkId: 'same-link',
  };
  const f = await fixture({ captureOrigin: () => origin });
  const frozen = await f.outbox.freezeUpdate({
    accountId: 'account-a',
    workspaceId: f.doc.id,
    generation: 1,
    updateId: 'old-same-source',
    bytes: new Uint8Array([1]),
    origin,
  });
  const original = await f.outbox.get(frozen.operationId);
  f.createTicket.mockRejectedValue(
    Object.assign(new Error('Denied'), {
      status: 403,
      code: 'LOCAL_DOCUMENT_ACCESS_DENIED',
    }),
  );
  const view = render(<f.App />);
  const controller = new AbortController();
  let settled = 0;
  try {
    await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
    const runtime = f.createDocumentSync.mock.results[0]!.value;
    const current = f.createClient.mock.calls[0]![0].waitForPendingUpdates!(
      controller.signal,
    ).then(
      () => {
        settled++;
      },
      () => undefined,
    );
    const broad = runtime
      .waitForPendingUpdates(f.doc.id, controller.signal)
      .then(
        () => {
          settled++;
        },
        () => undefined,
      );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(settled).toBe(0);
    expect(await f.outbox.get(frozen.operationId)).toEqual(original);
    controller.abort();
    await Promise.all([current, broad]);
  } finally {
    controller.abort();
    view.unmount();
  }
});

it.each([
  'unacquired',
  'foreign',
  'wrong-workspace',
  'detached',
  'stale-session',
  'aborted',
] as const)(
  'R169 explicit %s document cannot acquire foreground readiness',
  async (mode) => {
    const f = await fixture({
      captureOrigin: () => ({
        endpoint: 'https://server/',
        sessionId: 'session-account-a',
      }),
    });
    const view = render(<f.App editor={mode !== 'unacquired'} />);
    let supplied = f.doc;
    let other: WorkspaceDoc | undefined;
    const controller = new AbortController();
    try {
      if (mode !== 'unacquired')
        await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
      else
        await waitFor(() =>
          expect(f.createDocumentSync).toHaveBeenCalledOnce(),
        );
      const runtime = f.createDocumentSync.mock.results[0]!.value;
      if (mode === 'foreign' || mode === 'wrong-workspace') {
        other = await WorkspaceDoc.open({
          workspaceId: mode === 'foreign' ? f.doc.id : 'other-workspace',
          cacheKey: `foreign-${crypto.randomUUID()}`,
        });
        supplied = other;
      }
      if (mode === 'detached') {
        view.rerender(<f.App editor={false} />);
        await screen.findByText('Dashboard');
      }
      if (mode === 'stale-session')
        await act(async () => {
          await f.switchAccount();
        });
      if (mode === 'aborted') controller.abort();
      // The existing method ignores this proposed optional third argument. Its
      // current successful resolution for an unbound Doc is behavioral RED,
      // without importing a nonexistent interface or constructing a fake Doc.
      await expect(
        Reflect.apply(runtime.waitForPendingUpdates, runtime, [
          f.doc.id,
          controller.signal,
          supplied,
        ]),
      ).rejects.toBeDefined();
    } finally {
      controller.abort();
      view.unmount();
      await other?.destroy();
    }
  },
);

it('R171 acquired origin-less local Doc retains workspace-wide conservative recovery readiness', async () => {
  const f = await fixture();
  const original = await f.outbox.freezeUpdate({
    accountId: 'account-a',
    workspaceId: f.doc.id,
    generation: 1,
    updateId: 'legacy-source',
    bytes: new Uint8Array([1]),
  });
  f.createTicket.mockRejectedValue(
    Object.assign(new Error('Requires recovery'), { status: 409 }),
  );
  const view = render(<f.App />);
  const controller = new AbortController();
  let settled = false;
  try {
    await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
    const ready = f.createClient.mock.calls[0]![0].waitForPendingUpdates!(
      controller.signal,
    ).then(
      () => {
        settled = true;
      },
      () => undefined,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(settled).toBe(false);
    expect((await f.outbox.get(original.operationId))!.origin).toBeUndefined();
    controller.abort();
    await ready;
  } finally {
    controller.abort();
    view.unmount();
  }
});

it.each(['detach', 'abort', 'session'] as const)(
  'R171 %s during actual metadata await cannot release an obsolete foreground waiter',
  async (mode) => {
    const f = await fixture({
      captureOrigin: () => ({
        endpoint: 'https://server/',
        sessionId: 'session-account-a',
        linkId: 'current',
      }),
    });
    const saved = await f.outbox.freezeUpdate({
      accountId: 'account-a',
      workspaceId: f.doc.id,
      generation: 1,
      updateId: 'old',
      bytes: new Uint8Array([1]),
      origin: {
        endpoint: 'https://server/',
        sessionId: 'session-account-a',
        linkId: 'old',
      },
    });
    const original = await f.outbox.get(saved.operationId);
    f.createTicket.mockRejectedValue(
      Object.assign(new Error('Original denied'), {
        status: 403,
        code: 'LOCAL_DOCUMENT_ACCESS_DENIED',
      }),
    );
    const view = render(<f.App />);
    const controller = new AbortController();
    const heldReads: Array<() => void> = [];
    let releaseReads = false;
    let readySettled = false;
    try {
      await waitFor(() => expect(f.start).toHaveBeenCalledOnce());
      await waitFor(() => expect(f.createTicket).toHaveBeenCalledOnce());
      const runtime = f.createDocumentSync.mock.results[0]!.value;
      await waitFor(() =>
        expect(runtime.getStatus!(f.doc.id)).toMatchObject({
          status: 'unsynced',
          error: 'Original denied',
        }),
      );
      const read = f.outbox.getMetadata.bind(f.outbox);
      vi.spyOn(f.outbox, 'getMetadata').mockImplementation(async (id) => {
        if (id === saved.operationId && !releaseReads) {
          await new Promise<void>((resolve) => heldReads.push(resolve));
        }
        return read(id);
      });
      const ready = f.createClient.mock.calls[0]![0].waitForPendingUpdates!(
        controller.signal,
      );
      const outcome = ready.then(
        () => {
          readySettled = true;
          return { status: 'fulfilled' as const };
        },
        (reason: unknown) => {
          readySettled = true;
          return { status: 'rejected' as const, reason };
        },
      );
      await waitFor(() => expect(heldReads.length).toBeGreaterThan(0));
      expect(readySettled).toBe(false);
      if (mode === 'detach') {
        view.rerender(<f.App editor={false} />);
        await screen.findByText('Dashboard');
      } else if (mode === 'abort') controller.abort();
      else
        await act(async () => {
          await f.switchAccount();
        });
      releaseReads = true;
      heldReads.splice(0).forEach((release) => release());
      expect(await outcome).toMatchObject({
        status: 'rejected',
        reason: expect.anything(),
      });
      expect(await f.outbox.get(saved.operationId)).toEqual(original);
      expect(f.commit).not.toHaveBeenCalled();
    } finally {
      releaseReads = true;
      heldReads.splice(0).forEach((release) => release());
      controller.abort();
      view.unmount();
    }
  },
);
