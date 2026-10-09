import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';

it('reserves concurrent updates before asynchronous hashing and schedules without reading bytes', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const concurrent = new DocumentSyncOutbox({ indexedDB });
  await concurrent.hasUpdate('a', 'w');
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    bytes: new Uint8Array([1]),
  };
  let release!: () => void;
  let started!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hashing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const hashingSpy = vi
    .spyOn(crypto.subtle, 'digest')
    .mockImplementationOnce(async (...args) => {
      started();
      await blocked;
      return digest(...args);
    });
  try {
    const first = outbox.freezeUpdate({ ...input, updateId: 'first' });
    await hashing;
    await Promise.all([
      concurrent.freezeUpdate({ ...input, updateId: 'second' }),
      outbox.freezeUpdate({ ...input, updateId: 'third' }),
    ]);
    const reopened = new DocumentSyncOutbox({ indexedDB });
    // Recovery can finish the durable first record while its original hasher is suspended.
    expect((await reopened.list('a')).map((record) => record.updateId)).toEqual(
      ['first', 'second', 'third'],
    );
    const reading = vi.spyOn(Blob.prototype, 'arrayBuffer');
    try {
      expect(await reopened.listEntries('a')).toHaveLength(3);
      expect(reading).not.toHaveBeenCalled();
    } finally {
      reading.mockRestore();
    }
    release();
    await first;
  } finally {
    release();
    hashingSpy.mockRestore();
  }
});

it('recovers exact bytes and ordering after interruption between durable reservation and digest', async () => {
  const indexedDB = new IDBFactory();
  const original = new DocumentSyncOutbox({ indexedDB });
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    bytes: new Uint8Array([1, 2, 3]),
  };
  const hashing = vi
    .spyOn(crypto.subtle, 'digest')
    .mockRejectedValueOnce(new Error('Process stopped'));
  try {
    await expect(
      original.freezeUpdate({ ...input, updateId: 'first' }),
    ).rejects.toThrow('Process stopped');
  } finally {
    hashing.mockRestore();
  }
  const reopened = new DocumentSyncOutbox({ indexedDB });
  await reopened.freezeUpdate({ ...input, updateId: 'second' });
  const records = await reopened.list('a');
  expect(records.map((record) => record.updateId)).toEqual(['first', 'second']);
  expect(records[0]).toMatchObject({
    bytes: input.bytes,
    sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
  });
  expect(
    await reopened.freezeUpdate({ ...input, updateId: 'first' }),
  ).toMatchObject({ operationId: records[0]?.operationId });
  expect(await reopened.listEntries('a')).toHaveLength(2);
});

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

it('reopens a stored blob after a transient WebKit NotFoundError', async () => {
  const indexedDB = new IDBFactory();
  const open = vi.spyOn(indexedDB, 'open');
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const frozen = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1, 2, 3]),
  });
  const read = Blob.prototype.arrayBuffer;
  const failed = vi
    .spyOn(Blob.prototype, 'arrayBuffer')
    .mockRejectedValueOnce(
      new DOMException('The object can not be found here.', 'NotFoundError'),
    )
    .mockImplementation(function (this: Blob) {
      return read.call(this);
    });
  try {
    expect((await outbox.get(frozen.operationId))?.bytes).toEqual(frozen.bytes);
    expect(failed).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledTimes(2);
  } finally {
    failed.mockRestore();
    open.mockRestore();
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

it('R171 metadata reads the original stored tuple without decoding/hashing Blob or rewriting schedule', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const origin = {
    endpoint: 'https://original.test/',
    sessionId: 'old-session',
    linkId: 'old-link',
  };
  const frozen = await outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 7,
    updateId: 'original',
    bytes: new Uint8Array([1, 2, 3]),
    origin,
  });
  const original = await outbox.get(frozen.operationId);
  const schedule = await outbox.listEntries('a');
  const reading = vi.spyOn(Blob.prototype, 'arrayBuffer');
  const hashing = vi.spyOn(crypto.subtle, 'digest');
  try {
    const metadata = await outbox.getMetadata(frozen.operationId);
    expect(metadata).toEqual({
      operationId: frozen.operationId,
      accountId: 'a',
      workspaceId: 'w',
      kind: 'update',
      origin,
    });
    expect(await outbox.getMetadata('missing')).toBeNull();
    expect(reading).not.toHaveBeenCalled();
    expect(hashing).not.toHaveBeenCalled();
    expect(await outbox.listEntries('a')).toEqual(schedule);
    Reflect.set(metadata!.origin!, 'sessionId', 'caller-local-change');
    expect((await outbox.getMetadata(frozen.operationId))!.origin).toEqual(
      origin,
    );
  } finally {
    reading.mockRestore();
    hashing.mockRestore();
  }
  expect(await outbox.get(frozen.operationId)).toEqual(original);
});

it('R171 origin-less local metadata stays origin-less and seed identity never adopts a new source', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1, 2]),
  };
  const original = await outbox.freezeSeed(input);
  const stored = await outbox.get(original.operationId);
  const replacement = await outbox.freezeSeed({
    ...input,
    origin: { endpoint: 'https://current.test/', sessionId: 'new-session' },
  });
  expect(replacement.operationId).toBe(original.operationId);
  expect(await outbox.getMetadata(original.operationId)).toEqual({
    operationId: original.operationId,
    accountId: 'a',
    workspaceId: 'w',
    kind: 'seed',
  });
  expect(await outbox.get(original.operationId)).toEqual(stored);
});
