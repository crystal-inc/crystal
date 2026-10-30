import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';

async function openDatabase(indexedDB: IDBFactory, name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStore(database: IDBDatabase, store: string) {
  return new Promise<unknown[]>((resolve, reject) => {
    const request = database.transaction(store).objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function legacyFixture({
  bytes = new Blob([new Uint8Array([1, 2, 3])]),
  sha256 = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
}: { bytes?: Blob | Uint8Array; sha256?: string | null } = {}) {
  const indexedDB = new IDBFactory();
  const name = 'legacy-payloads';
  const record = {
    operationId: 'legacy-operation',
    accountId: 'a',
    workspaceId: 'w',
    kind: 'seed' as const,
    generation: null,
    updateId: null,
    identity: JSON.stringify(['a', 'w', 'seed', null, null]),
    bytes,
    byteLength: 3,
    sha256,
    uploadId: null,
    uploadUrl: null,
    state: 'frozen' as const,
  };
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = () => {
      const operations = request.result.createObjectStore('operations', {
        keyPath: 'operationId',
      });
      operations.createIndex('identity', 'identity', { unique: true });
      operations.createIndex('account', 'accountId');
      const schedule = request.result.createObjectStore('schedule', {
        keyPath: 'sequence',
        autoIncrement: true,
      });
      schedule.createIndex('account', 'accountId');
      schedule.createIndex('operation', 'operationId', { unique: true });
      operations.add(record);
      schedule.add({
        operationId: record.operationId,
        accountId: 'a',
        workspaceId: 'w',
        kind: 'seed',
        legacy: false,
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
  const outbox = new DocumentSyncOutbox({ indexedDB, name });
  await outbox.hasSeed('a', 'w');
  return { indexedDB, name, outbox, record };
}

it('captures only the input view before awaiting and stores immutable raw payload separately', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB, name: 'raw-payloads' });
  const source = new Uint8Array([90, 1, 2, 3, 91]);
  const freezing = outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: source.subarray(1, 4),
  });
  source.fill(8);
  const record = await freezing;
  const database = await openDatabase(indexedDB, 'raw-payloads');
  try {
    expect(record.bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(database.version).toBe(3);
    const [metadata] = await readStore(database, 'operations');
    expect(metadata).not.toHaveProperty('bytes');
    expect(await readStore(database, 'payloads')).toEqual([
      { operationId: record.operationId, bytes: new Uint8Array([1, 2, 3]) },
    ]);
    record.bytes.fill(7);
    expect(
      (
        await new DocumentSyncOutbox({ indexedDB, name: 'raw-payloads' }).get(
          record.operationId,
        )
      )?.bytes,
    ).toEqual(new Uint8Array([1, 2, 3]));
  } finally {
    database.close();
  }
});

it('writes payload once and keeps metadata reads and transfer patches free of payload IO', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const additions = vi.spyOn(IDBObjectStore.prototype, 'add');
  const puts = vi.spyOn(IDBObjectStore.prototype, 'put');
  let record = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1, 2, 3]),
  });
  const touchedPayloads: string[] = [];
  const originalGet = IDBObjectStore.prototype.get;
  const read = vi
    .spyOn(IDBObjectStore.prototype, 'get')
    .mockImplementation(function (this: IDBObjectStore, key) {
      if (this.name === 'payloads') touchedPayloads.push('get');
      return originalGet.call(this, key);
    });
  try {
    await outbox.getMetadata(record.operationId);
    await outbox.listEntries('a');
    record = await outbox.setTransfer(
      record.operationId,
      {
        state: 'transferring',
        uploadId: 'ticket',
        uploadUrl: '/ticket',
      },
      record,
    );
    record = await outbox.setTransfer(
      record.operationId,
      {
        state: 'committing',
        uploadId: 'ticket',
        uploadUrl: '/ticket',
      },
      record,
    );
    expect(touchedPayloads).toEqual([]);
    expect(record.state).toBe('committing');
    expect(
      additions.mock.contexts.filter(
        (store) => store instanceof IDBObjectStore && store.name === 'payloads',
      ),
    ).toHaveLength(1);
    expect(
      puts.mock.contexts.filter(
        (store) => store instanceof IDBObjectStore && store.name === 'payloads',
      ),
    ).toHaveLength(0);
    for (let i = 0; i < puts.mock.calls.length; i++) {
      const store = puts.mock.contexts[i];
      if (store instanceof IDBObjectStore && store.name === 'operations')
        expect(puts.mock.calls[i]![0]).not.toHaveProperty('bytes');
    }
  } finally {
    additions.mockRestore();
    puts.mockRestore();
    read.mockRestore();
  }
});

it.each(['blob', 'bytes'] as const)(
  'lazily promotes readable v2 %s bytes without changing schedule or identity',
  async (kind) => {
    const f = await legacyFixture({
      bytes:
        kind === 'blob'
          ? new Blob([new Uint8Array([1, 2, 3])])
          : new Uint8Array([1, 2, 3]),
    });
    const database = await openDatabase(f.indexedDB, f.name);
    try {
      const schedule = await f.outbox.listEntries('a');
      expect(await readStore(database, 'operations')).toEqual([f.record]);
      expect(await readStore(database, 'payloads')).toEqual([]);
      const [one, two] = await Promise.all([
        f.outbox.get(f.record.operationId),
        f.outbox.get(f.record.operationId),
      ]);
      expect(one?.bytes).toEqual(new Uint8Array([1, 2, 3]));
      expect(two).toEqual(one);
      expect(await f.outbox.listEntries('a')).toEqual(schedule);
      expect(await readStore(database, 'payloads')).toEqual([
        { operationId: f.record.operationId, bytes: new Uint8Array([1, 2, 3]) },
      ]);
      const [metadata] = await readStore(database, 'operations');
      expect(metadata).not.toHaveProperty('bytes');
      expect(metadata).toMatchObject({
        operationId: f.record.operationId,
        state: 'frozen',
        sha256: f.record.sha256,
      });
    } finally {
      database.close();
    }
  },
);

it('retains unreadable legacy bytes and its original schedule after the bounded fresh-connection retry', async () => {
  const f = await legacyFixture();
  const database = await openDatabase(f.indexedDB, f.name);
  const failure = new DOMException(
    'The object can not be found here.',
    'NotFoundError',
  );
  const reading = vi
    .spyOn(Blob.prototype, 'arrayBuffer')
    .mockRejectedValue(failure);
  try {
    const schedule = await f.outbox.listEntries('a');
    await expect(f.outbox.get(f.record.operationId)).rejects.toBe(failure);
    expect(reading).toHaveBeenCalledTimes(2);
    expect(await readStore(database, 'operations')).toEqual([f.record]);
    expect(await readStore(database, 'payloads')).toEqual([]);
    expect(await f.outbox.listEntries('a')).toEqual(schedule);
  } finally {
    reading.mockRestore();
    database.close();
  }
});

it('re-clones a transient legacy Blob once and promotes its successfully read exact bytes', async () => {
  const f = await legacyFixture();
  const opening = vi.spyOn(f.indexedDB, 'open');
  const original = Blob.prototype.arrayBuffer;
  const reading = vi
    .spyOn(Blob.prototype, 'arrayBuffer')
    .mockRejectedValueOnce(
      new DOMException('The object can not be found here.', 'NotFoundError'),
    )
    .mockImplementation(function (this: Blob) {
      return original.call(this);
    });
  try {
    expect((await f.outbox.get(f.record.operationId))?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(opening).toHaveBeenCalledTimes(1);
    reading.mockClear();
    expect((await f.outbox.get(f.record.operationId))?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(reading).not.toHaveBeenCalled();
  } finally {
    reading.mockRestore();
    opening.mockRestore();
  }
});

it('retains a legacy source whose materialized bytes fail its saved digest', async () => {
  const f = await legacyFixture({ sha256: 'b'.repeat(64) });
  const database = await openDatabase(f.indexedDB, f.name);
  try {
    await expect(f.outbox.get(f.record.operationId)).rejects.toThrow('digest');
    expect(await readStore(database, 'operations')).toEqual([f.record]);
    expect(await readStore(database, 'payloads')).toEqual([]);
    expect(await f.outbox.listEntries('a')).toHaveLength(1);
  } finally {
    database.close();
  }
});

it.each([
  'accountId',
  'workspaceId',
  'operationId',
  'generation',
  'updateId',
    'endpoint',
    'sessionId',
    'linkId',
  'sha256',
  'byteLength',
] as const)(
  'rejects a loaded payload with mismatching %s without changing saved metadata',
  async (field) => {
    const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
    const record = await outbox.freezeUpdate({
      accountId: 'a',
      workspaceId: 'w',
      generation: 7,
      updateId: 'original',
      bytes: new Uint8Array([1, 2, 3]),
      origin: {
        endpoint: 'https://original.test',
        sessionId: 'original-session',
        linkId: 'original-link',
      },
    });
    const supplied = { ...record };
    if (field === 'endpoint' || field === 'sessionId' || field === 'linkId')
      Reflect.set(supplied, 'origin', { ...record.origin, [field]: 'foreign' });
    else
      Reflect.set(
        supplied,
        field,
        typeof record[field] === 'number' ? 8 : 'foreign',
      );
    await expect(
      outbox.setTransfer(
        record.operationId,
        {
          state: 'committing',
          uploadId: 'ticket',
          uploadUrl: '/ticket',
        },
        supplied,
      ),
    ).rejects.toThrow('does not match');
    expect(await outbox.get(record.operationId)).toEqual(record);
  },
);

it('reuses loaded image bytes only for the exact saved content key', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const record = await outbox.freezeImage({
    accountId: 'a',
    workspaceId: 'w',
    key: 'original-key',
    bytes: new Uint8Array([1]),
  });
  if (record.kind !== 'image') throw new Error('Expected the frozen image.');
  await expect(
    outbox.setTransfer(
      record.operationId,
      {
        state: 'committing',
        uploadId: 'ticket',
        uploadUrl: '/ticket',
      },
      { ...record, updateId: 'another-key' },
    ),
  ).rejects.toThrow('does not match');
  expect(await outbox.get(record.operationId)).toEqual(record);
});

it('keeps a raw read consistent when removal races metadata and payload access', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const record = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1, 2, 3]),
  });
  const original = IDBObjectStore.prototype.get;
  let removal: Promise<void> | undefined;
  const reading = vi
    .spyOn(IDBObjectStore.prototype, 'get')
    .mockImplementation(function (this: IDBObjectStore, key) {
      const request = original.call(this, key);
      if (this.name === 'operations' && key === record.operationId)
        request.addEventListener(
          'success',
          () => {
            removal ??= outbox.remove(record.operationId);
          },
          { once: true },
        );
      return request;
    });
  try {
    expect((await outbox.get(record.operationId))?.bytes).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    await removal;
    expect(await outbox.get(record.operationId)).toBeNull();
    expect(await outbox.listEntries('a')).toEqual([]);
  } finally {
    reading.mockRestore();
  }
});

it.each(['delete', 'ticket', 'identity'] as const)(
  'does not overwrite a concurrent %s while promoting a legacy payload',
  async (race) => {
    const f = await legacyFixture({ sha256: null });
    const database = await openDatabase(f.indexedDB, f.name);
    let release!: () => void;
    let started!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const hashing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const hash = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementationOnce(async (...args) => {
        started();
        await blocked;
        return digest(...args);
      });
    const getting = f.outbox.get(f.record.operationId);
    try {
      await hashing;
      if (race === 'delete') await f.outbox.remove(f.record.operationId);
      else
        await new Promise<void>((resolve, reject) => {
          const transaction = database.transaction('operations', 'readwrite');
          transaction.objectStore('operations').put({
            ...f.record,
            state: 'committing',
            uploadId: 'new-ticket',
            uploadUrl: '/new-ticket',
            ...(race === 'identity' ? { accountId: 'another-account' } : {}),
          });
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(transaction.error);
        });
      release();
      if (race === 'identity') {
        await expect(getting).rejects.toThrow('identity changed');
        expect(await readStore(database, 'payloads')).toEqual([]);
        expect(await readStore(database, 'operations')).toMatchObject([
          { accountId: 'another-account', bytes: f.record.bytes },
        ]);
        return;
      }
      const result = await getting;
      if (race === 'delete') {
        expect(await f.outbox.get(f.record.operationId)).toBeNull();
        expect(await readStore(database, 'payloads')).toEqual([]);
        expect(await f.outbox.listEntries('a')).toEqual([]);
      } else {
        expect(result).toMatchObject({
          state: 'committing',
          uploadId: 'new-ticket',
          uploadUrl: '/new-ticket',
        });
        expect((await f.outbox.get(f.record.operationId))?.bytes).toEqual(
          new Uint8Array([1, 2, 3]),
        );
      }
    } finally {
      release();
      await getting.catch(() => undefined);
      hash.mockRestore();
      database.close();
    }
  },
);

it('retains metadata and reports a genuinely missing raw payload', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB, name: 'missing-payload' });
  const record = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  const database = await openDatabase(indexedDB, 'missing-payload');
  try {
    await new Promise<void>((resolve) => {
      const transaction = database.transaction('payloads', 'readwrite');
      transaction.objectStore('payloads').delete(record.operationId);
      transaction.oncomplete = () => resolve();
    });
    await expect(outbox.get(record.operationId)).rejects.toThrow(
      'pending operation is retained',
    );
    expect(await outbox.getMetadata(record.operationId)).toMatchObject({
      operationId: record.operationId,
      workspaceId: 'w',
    });
    expect(await outbox.listEntries('a')).toHaveLength(1);
  } finally {
    database.close();
  }
});

it('rolls back metadata and schedule after an asynchronous payload reservation failure', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB, name: 'atomic-payload' });
  await outbox.hasSeed('a', 'w');
  const database = await openDatabase(indexedDB, 'atomic-payload');
  const operationId = '00000000-0000-4000-8000-000000000000';
  const existing = { operationId, bytes: new Uint8Array([9]) };
  await new Promise<void>((resolve) => {
    const transaction = database.transaction('payloads', 'readwrite');
    transaction.objectStore('payloads').add(existing);
    transaction.oncomplete = () => resolve();
  });
  const ids = vi.spyOn(crypto, 'randomUUID').mockReturnValue(operationId);
  try {
    await expect(
      outbox.freezeSeed({
        accountId: 'a',
        workspaceId: 'w',
        bytes: new Uint8Array([1]),
      }),
    ).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await outbox.listEntries('a')).toEqual([]);
    expect(await readStore(database, 'operations')).toEqual([]);
    expect(await readStore(database, 'payloads')).toEqual([existing]);
  } finally {
    ids.mockRestore();
    database.close();
  }
});
