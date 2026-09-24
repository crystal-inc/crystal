import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';

it('stores immutable binary handles so transfer metadata does not serialize the full byte array', async () => {
  const indexedDB = new IDBFactory();
  const name = 'blob-outbox';
  const outbox = new DocumentSyncOutbox({ indexedDB, name });
  const frozen = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1, 2, 3]),
  });
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
  });
  const readStored = () =>
    new Promise<{ bytes: Blob; identity: string }>((resolve) => {
      const request = db
        .transaction('operations')
        .objectStore('operations')
        .get(frozen.operationId);
      request.onsuccess = () => resolve(request.result);
    });
  try {
    expect((await readStored()).bytes).toBeInstanceOf(Blob);
    frozen.bytes.fill(9);
    const transferring = await outbox.setTransfer(frozen.operationId, {
      uploadId: 'ticket',
      uploadUrl: '/rpc/uploads/ticket',
      state: 'transferring',
    });
    transferring.bytes.fill(8);
    expect((await readStored()).bytes).toBeInstanceOf(Blob);
    expect((await outbox.get(frozen.operationId))?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    // Older installations may still have a typed-array record. Keep it readable.
    const stored = await readStored();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('operations', 'readwrite');
      tx.objectStore('operations').put({
        ...transferring,
        identity: stored.identity,
        bytes: new Uint8Array([1, 2, 3]),
      });
      tx.oncomplete = () => resolve();
    });
    expect((await outbox.get(frozen.operationId))?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect((await outbox.list('a'))[0]?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  } finally {
    db.close();
  }
});

it('freezes a seed once and survives restart without sharing mutable byte arrays', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const bytes = new TextEncoder().encode('abc');
  const freezing = outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes,
  });
  // Mutate before the first asynchronous digest/storage step completes.
  bytes.fill(0);
  const frozen = await freezing;
  frozen.bytes.fill(1);
  const second = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes,
  });
  expect(second.operationId).toBe(frozen.operationId);
  expect(second.sha256).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  expect(
    (await new DocumentSyncOutbox({ indexedDB }).get(frozen.operationId))
      ?.bytes,
  ).toEqual(new TextEncoder().encode('abc'));
  await outbox.setTransfer(frozen.operationId, {
    uploadUrl: '/rpc/uploads/resumable-ticket',
    uploadId: 'resumable-ticket',
    state: 'transferring',
  });
  const restarted = new DocumentSyncOutbox({ indexedDB });
  const resumed = await restarted.get(frozen.operationId);
  expect(resumed).toMatchObject({
    operationId: frozen.operationId,
    sha256: frozen.sha256,
    uploadUrl: '/rpc/uploads/resumable-ticket',
    uploadId: 'resumable-ticket',
    state: 'transferring',
  });
  expect(resumed?.bytes).toEqual(new TextEncoder().encode('abc'));
});

it('roundtrips arbitrary frozen bytes while isolating accounts', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.uint8Array({ minLength: 1, maxLength: 2048 }),
      async (bytes) => {
        const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
        const first = await outbox.freezeSeed({
          accountId: 'a',
          workspaceId: 'w',
          bytes,
        });
        const other = await outbox.freezeSeed({
          accountId: 'b',
          workspaceId: 'w',
          bytes,
        });
        expect((await outbox.get(first.operationId))?.bytes).toEqual(bytes);
        expect(other.operationId).not.toBe(first.operationId);
        expect(
          (await outbox.list('a')).map((record) => record.operationId),
        ).toEqual([first.operationId]);
      },
    ),
    { numRuns: 30 },
  );
});

it('rejects reused update identity with different bytes without losing the original', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'u',
    bytes: new Uint8Array([1]),
  };
  const original = await outbox.freezeUpdate(input);
  await expect(
    outbox.freezeUpdate({ ...input, bytes: new Uint8Array([2]) }),
  ).rejects.toThrow();
  expect((await outbox.get(original.operationId))?.bytes).toEqual(input.bytes);
});

it('identifies pending seeds by account and document, excluding updates and removed seeds', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const seed = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  await outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'other',
    generation: 1,
    updateId: 'u',
    bytes: new Uint8Array([2]),
  });
  expect(await outbox.hasSeed('a', 'w')).toBe(true);
  expect(await outbox.hasSeed('b', 'w')).toBe(false);
  expect(await outbox.hasSeed('a', 'other')).toBe(false);
  await outbox.remove(seed.operationId);
  expect(await outbox.hasSeed('a', 'w')).toBe(false);
});
