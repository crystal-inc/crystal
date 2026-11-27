import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createDocumentSyncRuntime } from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import type { OutboxRecord } from '@/features/editor/core/workspace/documentSync/outbox';
import { DocumentUpdateRejectedError } from '@/features/editor/core/workspace/documentSync/documentUpdateRejected';

type RuntimeInput = Parameters<typeof createDocumentSyncRuntime>[0];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});
async function fixture() {
  const session = createBrowserAuthSession({
    baseUrl: 'https://server',
    fetch: vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            principal: {
              userId: 'account',
              sessionId: 'session',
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
  const doc = await WorkspaceDoc.open({
    workspaceId: `prep-${crypto.randomUUID()}`,
  });
  const origin = {
    endpoint: 'https://server/',
    sessionId: 'session',
    linkId: 'current',
  };
  let receive!: Parameters<RuntimeInput['createCoordinator']>[0];
  let block!: Parameters<RuntimeInput['createCoordinator']>[1];
  const coordinator = {
    enqueueSeed: vi.fn<
      ReturnType<RuntimeInput['createCoordinator']>['enqueueSeed']
    >(async () => undefined),
    enqueueUpdate: vi.fn(async () => undefined),
    hasPendingSeed: vi.fn(async () => false),
    hasPendingUpdate: vi.fn(async () => false),
    resume: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    retryDocument: vi.fn(async () => undefined),
  };
  const probe = vi.fn<RuntimeInput['probe']>(async () => ({
    status: 'existing',
  }));
  const runtime = createDocumentSyncRuntime({
    session,
    probe,
    captureOrigin: () => origin,
    createCoordinator: (onReceipt, onBlocked) => {
      receive = onReceipt;
      block = onBlocked;
      return coordinator;
    },
  });
  vi.useFakeTimers();
  const stop = runtime.start();
  const connected = vi.fn();
  const detach = runtime.ensureConnected(doc, connected);
  cleanups.push(async () => {
    detach();
    stop();
    session.invalidate();
    await doc.destroy();
  });
  const seed = (linkId = 'current'): OutboxRecord => ({
    kind: 'seed',
    origin: { ...origin, linkId },
    accountId: 'account',
    workspaceId: doc.id,
    operationId: 'seed',
    generation: null,
    updateId: null,
    bytes: new Uint8Array([1]),
    sha256: 'a'.repeat(64),
    byteLength: 1,
    uploadUrl: null,
    uploadId: null,
    state: 'frozen',
  });
  return {
    runtime,
    doc,
    session,
    probe,
    coordinator,
    connected,
    detach,
    receive,
    block,
    seed,
    stop,
  };
}

it.each(['probe', 'capture', 'seed'] as const)(
  'exposes the first %s preparation failure through empty drains until existing-document recovery',
  async (phase) => {
    const f = await fixture();
    const first = deferred<{ status: 'existing' | 'missing' }>();
    const seed = deferred<void>();
    f.probe.mockImplementationOnce(() => first.promise);
    const error = new Error(`${phase} preparation failed`);
    const capture = vi.spyOn(f.doc, 'captureSnapshot');
    if (phase === 'capture')
      capture.mockImplementationOnce(() => {
        throw error;
      });
    if (phase === 'seed')
      f.coordinator.enqueueSeed.mockImplementationOnce(() => seed.promise);
    const changed = vi.fn();
    f.runtime.subscribeStatus!(changed);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.connected).not.toHaveBeenCalled();
    if (phase === 'probe') first.reject(error);
    else first.resolve({ status: 'missing' });
    await vi.advanceTimersByTimeAsync(0);
    if (phase === 'seed') {
      expect(f.coordinator.enqueueSeed).toHaveBeenCalledOnce();
      seed.reject(error);
      await vi.advanceTimersByTimeAsync(0);
    }
    const failed = { status: 'unsynced', error: error.message };
    expect(f.runtime.getStatus!(f.doc.id)).toEqual(failed);
    expect(changed).toHaveBeenCalled();
    expect(f.runtime.getStatus!('other-workspace')).toEqual({
      status: 'synced',
      error: null,
    });
    // An empty durable queue does not imply a prepared document.
    f.probe.mockRejectedValueOnce(new Error('later failure'));
    await f.runtime.retryWorkspace!(f.doc.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.runtime.getStatus!(f.doc.id)).toEqual(failed);
    expect(f.connected).not.toHaveBeenCalled();
    f.probe.mockResolvedValue({ status: 'existing' });
    await f.runtime.retryWorkspace!(f.doc.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.runtime.getStatus!(f.doc.id)).toEqual({
      status: 'synced',
      error: null,
    });
    expect(f.connected).toHaveBeenCalledOnce();
  },
);

it('keeps preparation errors until the current-origin seed receipt settles', async () => {
  const f = await fixture();
  f.probe.mockRejectedValueOnce(new Error('capture gate failed'));
  await vi.advanceTimersByTimeAsync(0);
  const failed = { status: 'unsynced', error: 'capture gate failed' };
  expect(f.runtime.getStatus!(f.doc.id)).toEqual(failed);
  f.probe.mockResolvedValue({ status: 'missing' });
  await f.runtime.retryWorkspace!(f.doc.id);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.coordinator.enqueueSeed).toHaveBeenCalledOnce();
  expect(f.runtime.getStatus!(f.doc.id)).toEqual(failed);
  f.receive(f.seed('retired-link'), {
    documentId: f.doc.id,
    generation: 1,
    snapshotDigest: 'old',
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.runtime.getStatus!(f.doc.id)).toEqual(failed);
  expect(f.connected).not.toHaveBeenCalled();
  f.receive(f.seed(), {
    documentId: f.doc.id,
    generation: 1,
    snapshotDigest: 'current',
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(f.runtime.getStatus!(f.doc.id)).toEqual({
    status: 'synced',
    error: null,
  });
  expect(f.connected).toHaveBeenCalledOnce();
});

it.each(['stop', 'session'] as const)(
  'ignores a retired %s preparation failure and never connects it',
  async (retire) => {
    const f = await fixture();
    const probe = deferred<{ status: 'existing' | 'missing' }>();
    f.probe.mockImplementationOnce(() => probe.promise);
    const changed = vi.fn();
    f.runtime.subscribeStatus!(changed);
    await vi.advanceTimersByTimeAsync(0);
    if (retire === 'stop') f.stop();
    else f.session.invalidate();
    probe.reject(new Error('retired failure'));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.runtime.getStatus!(f.doc.id)).toEqual({
      status: 'synced',
      error: null,
    });
    expect(changed).not.toHaveBeenCalled();
    expect(f.connected).not.toHaveBeenCalled();
  },
);

it('does not publish a late preparation rejection after the exact seed receipt made the job ready', async () => {
  const f = await fixture();
  const seed = deferred<void>();
  f.probe.mockResolvedValue({ status: 'missing' });
  f.coordinator.enqueueSeed.mockImplementationOnce(() => seed.promise);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.coordinator.enqueueSeed).toHaveBeenCalledOnce();
  f.receive(f.seed(), {
    documentId: f.doc.id,
    generation: 1,
    snapshotDigest: 'current',
  });
  await vi.advanceTimersByTimeAsync(0);
  seed.reject(new Error('late retired preparation failure'));
  await vi.advanceTimersByTimeAsync(0);
  expect(f.runtime.getStatus!(f.doc.id)).toEqual({
    status: 'synced',
    error: null,
  });
  expect(f.connected).toHaveBeenCalledOnce();
});

it.each(['existing', 'missing'] as const)(
  're-probes the current source after a retained foreign-only startup seed settles (%s)',
  async (outcome) => {
    const f = await fixture();
    f.coordinator.hasPendingSeed.mockResolvedValue(true);
    const probe = deferred<{ status: 'existing' | 'missing' }>();
    f.probe.mockImplementationOnce(() => probe.promise);
    const capture = vi.spyOn(f.doc, 'captureSnapshot');
    await vi.advanceTimersByTimeAsync(0);
    // Only retained source A exists: current source B has neither probed nor frozen bytes.
    expect(f.probe).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(f.coordinator.enqueueSeed).not.toHaveBeenCalled();
    expect(f.connected).not.toHaveBeenCalled();
    f.coordinator.hasPendingSeed.mockResolvedValue(false);
    f.receive(f.seed('retired-link'), {
      documentId: f.doc.id,
      generation: 1,
      snapshotDigest: 'source-A',
    });
    // A's receipt cannot establish B's authority, even during recovery.
    expect(f.connected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.probe).toHaveBeenCalledOnce();
    expect(capture).not.toHaveBeenCalled();
    expect(f.coordinator.enqueueSeed).not.toHaveBeenCalled();
    expect(f.connected).not.toHaveBeenCalled();
    probe.resolve({ status: outcome });
    await vi.advanceTimersByTimeAsync(0);
    if (outcome === 'missing') {
      expect(f.coordinator.enqueueSeed).toHaveBeenCalledOnce();
      expect(f.coordinator.enqueueSeed.mock.calls[0]?.[0]).toMatchObject({
        origin: f.seed().origin,
        accountId: 'account',
        workspaceId: f.doc.id,
      });
      expect(f.connected).not.toHaveBeenCalled();
      f.receive(f.seed(), {
        documentId: f.doc.id,
        generation: 1,
        snapshotDigest: 'source-B',
      });
      await vi.advanceTimersByTimeAsync(0);
    } else expect(f.coordinator.enqueueSeed).not.toHaveBeenCalled();
    expect(f.connected).toHaveBeenCalledOnce();
    expect(f.runtime.getStatus!(f.doc.id)).toEqual({
      status: 'synced',
      error: null,
    });
  },
);

it.each([
  {
    kind: 'empty-message DOMException',
    error: () => new DOMException('', 'QuotaExceededError'),
    message: 'QuotaExceededError',
  },
  {
    kind: 'blank string',
    error: () => '   ',
    message: 'These changes could not be synced.',
  },
  {
    kind: 'unrecognized object',
    error: () => ({ message: 'private detail', secret: 'not rendered' }),
    message: 'These changes could not be synced.',
  },
  {
    kind: 'browser DOMException',
    error: () =>
      new DOMException('Storage quota exceeded', 'QuotaExceededError'),
    message: 'Storage quota exceeded',
  },
  {
    kind: 'string',
    error: () => 'Failed to fetch document seed',
    message: 'Failed to fetch document seed',
  },
])(
  'preserves a meaningful $kind preparation rejection in the existing status',
  async ({ error, message }) => {
    const f = await fixture();
    f.probe.mockRejectedValueOnce(error());
    await vi.advanceTimersByTimeAsync(0);
    expect(f.runtime.getStatus!(f.doc.id)).toEqual({
      status: 'unsynced',
      error: message,
    });
    expect(f.connected).not.toHaveBeenCalled();
    f.probe.mockResolvedValue({ status: 'existing' });
    await f.runtime.retryWorkspace!(f.doc.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.runtime.getStatus!(f.doc.id)).toEqual({
      status: 'synced',
      error: null,
    });
    expect(f.connected).toHaveBeenCalledOnce();
  },
);

it('fails the waiting update with its rejection and reports the document out of sync', async () => {
  const f = await fixture();
  const receipt = f.runtime.enqueueDocumentUpdate!(f.doc, {
    workspaceId: f.doc.id,
    generation: 1,
    updateId: 'refused',
    bytes: new Uint8Array([1]),
  });
  await vi.waitFor(() =>
    expect(f.coordinator.enqueueUpdate).toHaveBeenCalled(),
  );
  const rejection = new DocumentUpdateRejectedError(
    'server',
    'UPDATE_REJECTED',
  );
  // The refused operation stays in the outbox.
  f.coordinator.hasPendingUpdate.mockResolvedValue(true);
  f.block(
    {
      kind: 'update',
      origin: {
        endpoint: 'https://server/',
        sessionId: 'session',
        linkId: 'current',
      },
      accountId: 'account',
      workspaceId: f.doc.id,
      operationId: 'refused-op',
      generation: 1,
      updateId: 'refused',
      bytes: new Uint8Array([1]),
      sha256: 'b'.repeat(64),
      byteLength: 1,
      uploadUrl: null,
      uploadId: null,
      state: 'committing',
    },
    rejection,
  );
  await expect(receipt).rejects.toBe(rejection);
  await vi.runOnlyPendingTimersAsync();
  expect(f.runtime.getStatus!(f.doc.id)).toMatchObject({
    status: 'unsynced',
    failure: 'update-rejected',
  });
});

it('tells the editor waiting on a refused queue instead of leaving it waiting, until the queue recovers', async () => {
  const f = await fixture();
  const retireCoveredUpdates = vi.fn(async () => 1);
  Object.assign(f.coordinator, { retireCoveredUpdates });
  // The refused operation keeps the queue non-empty.
  f.coordinator.hasPendingUpdate.mockResolvedValue(true);
  const before = f.runtime.waitForPendingUpdates(
    f.doc.id,
    new AbortController().signal,
    f.doc,
  );
  void before.catch(() => undefined);
  const rejection = new DocumentUpdateRejectedError(
    'server',
    'UPDATE_REJECTED',
  );
  const refused: OutboxRecord = {
    kind: 'update',
    origin: {
      endpoint: 'https://server/',
      sessionId: 'session',
      linkId: 'current',
    },
    accountId: 'account',
    workspaceId: f.doc.id,
    operationId: 'refused-op',
    generation: 1,
    updateId: 'refused',
    bytes: new Uint8Array([1]),
    sha256: 'b'.repeat(64),
    byteLength: 1,
    uploadUrl: null,
    uploadId: null,
    state: 'committing',
  };
  f.block(refused, rejection);
  await expect(before).rejects.toBe(rejection);
  // An editor that starts waiting after the refusal is told too.
  await expect(
    f.runtime.waitForPendingUpdates(
      f.doc.id,
      new AbortController().signal,
      f.doc,
    ),
  ).rejects.toBe(rejection);

  await f.runtime.retireCoveredUpdates!(f.doc, {
    stateVector: new Uint8Array([0]),
    deletions: new Uint8Array([0, 0]),
  });
  expect(retireCoveredUpdates).toHaveBeenCalledWith(
    expect.objectContaining({ accountId: 'account', workspaceId: f.doc.id }),
  );
  expect(f.runtime.getStatus!(f.doc.id).failure).toBeUndefined();
  f.coordinator.hasPendingUpdate.mockResolvedValue(false);
  await expect(
    f.runtime.waitForPendingUpdates(
      f.doc.id,
      new AbortController().signal,
      f.doc,
    ),
  ).resolves.toBeUndefined();
});

it('keeps held copies unsendable past the sync lifetime until their hold releases', async () => {
  const f = await fixture();
  const release = vi.fn();
  const freezing = deferred<void>();
  const coordinator = Object.assign(f.coordinator, {
    freezeRealtimeUpdate: vi.fn(async (): Promise<void> => undefined),
    releaseRealtimeUpdate: release,
  });
  await vi.advanceTimersByTimeAsync(0);
  const update = (updateId: string) => ({
    workspaceId: f.doc.id,
    generation: 3,
    updateId,
    bytes: new Uint8Array([1]),
  });
  const releaseHold = f.doc.holdOutboundForAtomic();
  await f.runtime.freezeRealtimeUpdate!(f.doc, update('plain'));
  await f.runtime.freezeRealtimeUpdate!(f.doc, {
    ...update('held'),
    held: true,
  });
  coordinator.freezeRealtimeUpdate.mockImplementationOnce(
    () => freezing.promise,
  );
  const late = f.runtime.freezeRealtimeUpdate!(f.doc, {
    ...update('late'),
    held: true,
  });
  f.detach();
  freezing.resolve();
  await late;
  const released = () =>
    release.mock.calls.map(
      ([input]) => (input as { updateId: string }).updateId,
    );
  expect(released()).toEqual(['plain']);
  releaseHold();
  expect([...new Set(released())].sort()).toEqual(['held', 'late', 'plain']);
  for (const [input] of release.mock.calls)
    expect(input).not.toHaveProperty('held');
});
