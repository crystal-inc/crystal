import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  DocumentSyncOutbox,
  type OutboxRecord,
} from '@/features/editor/core/workspace/documentSync/outbox';
import { DocumentSyncCoordinator } from '@/features/editor/core/workspace/documentSync/documentSyncCoordinator';
import { DocumentUpdateRejectedError } from '@/features/editor/core/workspace/documentSync/documentUpdateRejected';

function capture(doc: Y.Doc, mutate: () => void): Uint8Array {
  let captured: Uint8Array | null = null;
  const listener = (update: Uint8Array) => {
    captured = update.slice();
  };
  doc.on('update', listener);
  doc.transact(mutate);
  doc.off('update', listener);
  if (!captured) throw new Error('mutation emitted no update');
  return captured;
}

/**
 * A device whose local history the server never fully received: `live` holds
 * a prerequisite (three list items) the server lacks, and the queued update
 * deletes one of them — exactly what the server refuses as an update naming
 * history it does not have.
 */
function scenario() {
  const live = new Y.Doc();
  live.getMap('meta').set('title', 'Sample');
  const server = new Y.Doc();
  Y.applyUpdate(server, Y.encodeStateAsUpdate(live));
  // Written locally, never delivered: in neither the outbox nor the server.
  live.getArray<string>('items').insert(0, ['a', 'b', 'c']);
  const dependent = capture(live, () => live.getArray('items').delete(1, 1));
  return { live, server, dependent };
}

/** Applies a committed update the way the server does: refuse unresolved history. */
function serverCommit(server: Y.Doc) {
  const committed: string[] = [];
  let serverSeq = 0;
  const commit = vi.fn(async (record: OutboxRecord) => {
    committed.push(record.updateId!);
    const probe = new Y.Doc();
    Y.applyUpdate(probe, Y.encodeStateAsUpdate(server));
    Y.applyUpdate(probe, record.bytes);
    const store = probe.store as unknown as {
      pendingStructs: unknown;
      pendingDs: unknown;
    };
    const unresolved =
      store.pendingStructs !== null || store.pendingDs !== null;
    probe.destroy();
    if (unresolved)
      throw Object.assign(new Error('Document rejected'), {
        status: 422,
        code: 'UPDATE_REJECTED',
      });
    Y.applyUpdate(server, record.bytes);
    return {
      generation: record.generation,
      updateId: record.updateId,
      serverSeq: ++serverSeq,
      stateHash: `sha256:${'0'.repeat(64)}`,
    };
  });
  return { commit, committed };
}

function coordinatorFor(
  outbox: DocumentSyncOutbox,
  commit: (record: OutboxRecord) => Promise<unknown>,
  onBlocked = vi.fn(),
) {
  return new DocumentSyncCoordinator({
    outbox,
    transport: { upload: async () => ({ uploadId: 'staged' }) },
    createTicket: async () => ({
      uploadId: 'staged',
      url: 'https://server/rpc/uploads/staged',
    }),
    commit: (record) => commit(record),
    getAccountId: () => 'a',
    onBlocked,
  });
}

const update = (updateId: string, bytes: Uint8Array) => ({
  accountId: 'a',
  workspaceId: 'w',
  generation: 1,
  updateId,
  bytes,
});

it('a catch-up lands ahead of a refused queue and retires the updates it covers by proof', async () => {
  const { live, server, dependent } = scenario();
  // An update another replica wrote: its content is not in this device's
  // document, so no proof from this document can retire it.
  const foreign = new Y.Doc();
  Y.applyUpdate(foreign, Y.encodeStateAsUpdate(server));
  const elsewhere = capture(foreign, () =>
    foreign.getMap('meta').set('elsewhere', true),
  );
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  await outbox.freezeUpdate(update('dependent', dependent));
  await outbox.freezeUpdate(update('elsewhere', elsewhere));
  const { commit, committed } = serverCommit(server);
  const onBlocked = vi.fn();
  const coordinator = coordinatorFor(outbox, commit, onBlocked);

  await expect(coordinator.resume('a')).rejects.toBeInstanceOf(
    DocumentUpdateRejectedError,
  );
  expect(committed).toEqual(['dependent']);
  expect(onBlocked.mock.calls[0]![1]).toMatchObject({
    reason: 'UPDATE_REJECTED',
  });

  const catchUp = Y.diffUpdate(
    Y.encodeStateAsUpdate(live),
    Y.encodeStateVector(server),
  );
  await coordinator.enqueueUpdate(update('catch-up', catchUp), {
    stateVector: Y.encodeStateVector(live),
  });
  await coordinator.resume('a');

  // The refused update is never committed again: the catch-up carried it.
  // The uncovered one stays queued and commits on its own once unblocked.
  expect(committed).toEqual(['dependent', 'catch-up', 'elsewhere']);
  expect(await outbox.listEntries('a')).toEqual([]);
  expect(server.getArray('items').toArray()).toEqual(['a', 'c']);
  expect(server.getMap('meta').toJSON()).toEqual({
    title: 'Sample',
    elsewhere: true,
  });
});

it('holds the refused queue behind a realtime catch-up and retires it on the verified acknowledgement', async () => {
  const { live, server, dependent } = scenario();
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  await outbox.freezeUpdate(update('dependent', dependent));
  const { commit, committed } = serverCommit(server);
  const coordinator = coordinatorFor(outbox, commit);
  await expect(coordinator.resume('a')).rejects.toBeDefined();

  const input = update(
    'catch-up',
    Y.diffUpdate(Y.encodeStateAsUpdate(live), Y.encodeStateVector(server)),
  );
  await coordinator.freezeRealtimeUpdate(input, {
    stateVector: Y.encodeStateVector(live),
  });
  // While the catch-up travels over the socket, the queue it repairs waits.
  await coordinator.resume('a');
  expect(committed).toEqual(['dependent']);

  Y.applyUpdate(server, input.bytes);
  await expect(
    coordinator.acknowledgeRealtimeUpdate(input, {
      generation: 1,
      updateId: 'catch-up',
      serverSeq: 1,
      stateHash: `sha256:${'0'.repeat(64)}`,
    }),
  ).resolves.toBe(true);
  expect(await outbox.listEntries('a')).toEqual([]);
  await coordinator.resume('a');
  expect(committed).toEqual(['dependent']);
  expect(server.getArray('items').toArray()).toEqual(['a', 'c']);
});

it('stops on a refused catch-up without retrying it or the queue behind it', async () => {
  const { live, server, dependent } = scenario();
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  await outbox.freezeUpdate(update('dependent', dependent));
  const { commit } = serverCommit(server);
  const attempts: string[] = [];
  const onBlocked = vi.fn();
  const coordinator = coordinatorFor(
    outbox,
    async (record) => {
      attempts.push(record.updateId!);
      if (record.updateId === 'catch-up')
        throw Object.assign(new Error('Document rejected'), {
          status: 422,
          code: 'PROTECTED_WORKSPACE_ROOT_VIOLATION',
        });
      return commit(record);
    },
    onBlocked,
  );
  await expect(coordinator.resume('a')).rejects.toBeDefined();
  await coordinator.enqueueUpdate(
    update(
      'catch-up',
      Y.diffUpdate(Y.encodeStateAsUpdate(live), Y.encodeStateVector(server)),
    ),
    { stateVector: Y.encodeStateVector(live) },
  );
  await expect(coordinator.resume('a')).rejects.toBeInstanceOf(
    DocumentUpdateRejectedError,
  );
  expect(attempts).toEqual(['dependent', 'catch-up']);
  expect(onBlocked.mock.calls.at(-1)![1]).toMatchObject({
    reason: 'PROTECTED_WORKSPACE_ROOT_VIOLATION',
  });
  // Every byte stays saved locally.
  expect(
    (await outbox.list('a')).map((record) => record.updateId).sort(),
  ).toEqual(['catch-up', 'dependent']);
});

it('retires the updates a server-held document state covers when nothing is left to send', async () => {
  const { live, server, dependent } = scenario();
  // The prerequisite reached the server after all, by another route.
  Y.applyUpdate(server, Y.encodeStateAsUpdate(live));
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  await outbox.freezeUpdate(update('dependent', dependent));
  const coordinator = coordinatorFor(outbox, serverCommit(server).commit);
  const nothingMissing = Y.diffUpdate(
    Y.encodeStateAsUpdate(live),
    Y.encodeStateVector(server),
  );
  await expect(
    coordinator.retireCoveredUpdates({
      accountId: 'a',
      workspaceId: 'w',
      stateVector: Y.encodeStateVector(live),
      deletions: nothingMissing,
    }),
  ).resolves.toBe(1);
  expect(await outbox.listEntries('a')).toEqual([]);
});
