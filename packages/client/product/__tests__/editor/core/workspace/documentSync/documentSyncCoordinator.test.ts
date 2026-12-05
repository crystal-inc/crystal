import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { stubRequestSession } from '../../../../features/auth/_requestAuthorization';
import {
  DocumentSyncOutbox,
  type OutboxRecord,
} from '@/features/editor/core/workspace/documentSync/outbox';
import {
  DocumentSyncCoordinator,
  createDocumentSyncHttp,
  type DocumentSyncReceipt,
} from '@/features/editor/core/workspace/documentSync/documentSyncCoordinator';
import { DocumentUpdateRejectedError } from '@/features/editor/core/workspace/documentSync/documentUpdateRejected';

function fixture() {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const upload = vi.fn(async (record: { operationId: string }) => {
    expect(await outbox.get(record.operationId)).not.toBeNull();
    return { uploadId: 'staged-test' };
  });
  const commit = vi.fn(
    async (
      record: Awaited<ReturnType<typeof outbox.freezeSeed>>,
    ): Promise<DocumentSyncReceipt> => ({
      documentId: record.workspaceId,
      generation: 1,
      snapshotDigest: record.sha256,
    }),
  );
  const createTicket = vi.fn(async () => ({
    uploadId: 'staged-test',
    url: 'https://server/rpc/uploads/staged-test',
  }));
  const make = () =>
    new DocumentSyncCoordinator({
      outbox,
      transport: { upload },
      createTicket,
      commit,
      getAccountId: () => 'a',
    });
  return { outbox, upload, commit, createTicket, make };
}

it('recovers durable update FIFO after restart and retries its refused first update', async () => {
  const indexedDB = new IDBFactory();
  const original = new DocumentSyncOutbox({ indexedDB });
  const ids = vi.spyOn(crypto, 'randomUUID');
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    bytes: new Uint8Array([1]),
  };
  try {
    ids.mockReturnValueOnce('ffffffff-ffff-4fff-8fff-ffffffffffff');
    await original.freezeUpdate({ ...input, updateId: 'first' });
    ids.mockReturnValueOnce('00000000-0000-4000-8000-000000000000');
    await original.freezeUpdate({ ...input, updateId: 'second' });
  } finally {
    ids.mockRestore();
  }
  // Seed priority must survive even when it was persisted after the updates.
  await original.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: input.bytes,
  });
  await original.freezeUpdate({
    ...input,
    workspaceId: 'other',
    updateId: 'other',
  });
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const committed: string[] = [];
  const failure = Object.assign(new Error('Invalid first update'), {
    status: 422,
  });
  let refuseFirst = true;
  const coordinator = new DocumentSyncCoordinator({
    outbox,
    getAccountId: () => 'a',
    createTicket: async () => ({ uploadId: 'ticket', url: '/ticket' }),
    transport: { upload: async () => ({ uploadId: 'ticket' }) },
    commit: async (record) => {
      committed.push(record.updateId ?? 'seed');
      if (record.kind === 'seed')
        return {
          documentId: record.workspaceId,
          generation: 1,
          snapshotDigest: record.sha256,
        };
      if (refuseFirst && record.updateId === 'first') throw failure;
      return {
        generation: 1,
        updateId: record.updateId,
        serverSeq: committed.length,
        stateHash: `sha256:${'a'.repeat(64)}`,
      };
    },
  });
  await expect(coordinator.resume('a')).rejects.toBe(failure);
  expect(committed).toEqual(['seed', 'first', 'other']);
  expect((await outbox.list('a')).map((record) => record.updateId)).toEqual([
    'first',
    'second',
  ]);

  await outbox.freezeUpdate({
    ...input,
    workspaceId: 'other',
    updateId: 'other-after-retry',
    bytes: new Uint8Array([2]),
  });
  refuseFirst = false;
  await coordinator.resume('a');
  expect(committed).toEqual([
    'seed',
    'first',
    'other',
    'first',
    'second',
    'other-after-retry',
  ]);
  expect(await outbox.list('a')).toEqual([]);
});

it.each([1, 2])(
  'preserves legacy bytes on upgrade and gates only ambiguous document order (%s old updates)',
  async (count) => {
    const source = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
    const input = {
      accountId: 'a',
      workspaceId: 'w',
      generation: 1,
      bytes: new Uint8Array([1, 2, 3]),
    };
    const legacy: OutboxRecord[] = [];
    for (let i = 0; i < count; i++)
      legacy.push(
        await source.freezeUpdate({ ...input, updateId: `old-${i}` }),
      );
    const indexedDB = new IDBFactory();
    // Fixture from the actual previous schema: UUID keys contain no chronology.
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('legacy', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('operations', {
          keyPath: 'operationId',
        });
        store.createIndex('account', 'accountId');
        store.createIndex('identity', 'identity', { unique: true });
        for (const record of legacy)
          store.add({
            ...record,
            identity: JSON.stringify([
              record.accountId,
              record.workspaceId,
              record.kind,
              record.generation,
              record.updateId,
            ]),
          });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    const outbox = new DocumentSyncOutbox({ indexedDB, name: 'legacy' });
    await outbox.freezeUpdate({ ...input, updateId: 'new' });
    await outbox.freezeUpdate({
      ...input,
      workspaceId: 'other',
      updateId: 'other',
    });
    const committed: string[] = [];
    const coordinator = new DocumentSyncCoordinator({
      outbox,
      getAccountId: () => 'a',
      createTicket: async () => ({ uploadId: 'ticket', url: '/ticket' }),
      transport: { upload: async () => ({ uploadId: 'ticket' }) },
      commit: async (record) => {
        committed.push(record.updateId ?? 'seed');
        return {
          generation: 1,
          updateId: record.updateId,
          serverSeq: committed.length,
          stateHash: `sha256:${'a'.repeat(64)}`,
        };
      },
    });
    if (count > 1) {
      await expect(coordinator.resume('a')).rejects.toMatchObject({
        code: 'OUTBOX_ORDER_UNKNOWN',
        workspaceId: 'w',
      });
      expect(committed).toEqual(['other']);
      for (const record of legacy)
        expect(await outbox.get(record.operationId)).toMatchObject(record);
      expect(await outbox.list('a')).toHaveLength(3);
    } else {
      await coordinator.resume('a');
      expect(committed).toEqual(['old-0', 'new', 'other']);
      expect(await outbox.list('a')).toEqual([]);
    }
  },
);

it('fails a blocked v1 upgrade promptly and retries after the older tab closes without losing bytes', async () => {
  const indexedDB = new IDBFactory();
  const oldRecord = {
    operationId: 'old-update',
    accountId: 'a',
    workspaceId: 'w',
    kind: 'update',
    generation: 1,
    updateId: 'old',
    bytes: new Uint8Array([1, 2, 3]),
    byteLength: 3,
    sha256: '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81',
    uploadUrl: null,
    uploadId: null,
    state: 'frozen',
    identity: JSON.stringify(['a', 'w', 'update', 1, 'old']),
  };
  const oldConnection = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('blocked-upgrade', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('operations', {
        keyPath: 'operationId',
      });
      store.createIndex('account', 'accountId');
      store.createIndex('identity', 'identity', { unique: true });
      store.add(oldRecord);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  // Actual older code has no versionchange handler and holds this connection open.
  const outbox = new DocumentSyncOutbox({ indexedDB, name: 'blocked-upgrade' });
  const committed: string[] = [];
  const coordinator = new DocumentSyncCoordinator({
    outbox,
    getAccountId: () => 'a',
    createTicket: async () => ({ uploadId: 'ticket', url: '/ticket' }),
    transport: { upload: async () => ({ uploadId: 'ticket' }) },
    commit: async (record) => {
      committed.push(record.updateId ?? 'seed');
      return {
        generation: 1,
        updateId: record.updateId,
        serverSeq: committed.length,
        stateHash: `sha256:${'a'.repeat(64)}`,
      };
    },
  });
  let failure: unknown;
  void coordinator.resume('a').catch((error: unknown) => {
    failure = error;
  });
  try {
    await vi.waitFor(() =>
      expect(failure).toMatchObject({
        code: 'OUTBOX_UPGRADE_BLOCKED',
        message: expect.stringMatching(/close or reload.*older.*tabs/i),
      }),
    );
    await coordinator.stop();
    await expect(coordinator.resume('a')).rejects.toMatchObject({
      code: 'OUTBOX_UPGRADE_BLOCKED',
    });
    expect(committed).toEqual([]);
    // A second open sits behind the first request and receives no blocked event.
    // Its caller must still settle within the bounded open deadline.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const queued = new DocumentSyncOutbox({
        indexedDB,
        name: 'blocked-upgrade',
      });
      const timedOut = expect(queued.listEntries('a')).rejects.toMatchObject({
        code: 'OUTBOX_OPEN_TIMEOUT',
      });
      await vi.advanceTimersByTimeAsync(5_000);
      await timedOut;
    } finally {
      vi.useRealTimers();
    }
  } finally {
    oldConnection.close();
  }
  await vi.waitFor(async () =>
    expect(await outbox.get('old-update')).toMatchObject(oldRecord),
  );
  await outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'new',
    bytes: new Uint8Array([4]),
  });
  await coordinator.resume('a');
  expect(committed).toEqual(['old', 'new']);
  expect(await outbox.list('a')).toEqual([]);
});

it('isolates terminal ticket and commit failures without overtaking the refused document', async () => {
  const f = fixture();
  const first = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'failed',
    bytes: new Uint8Array([1, 2]),
  });
  const later = await f.outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'failed',
    generation: 1,
    updateId: 'later',
    bytes: new Uint8Array([3]),
  });
  const failures = [
    { status: 403, code: 'LOCAL_DOCUMENT_ACCESS_DENIED', phase: 'ticket' },
    { status: 413, code: 'DOCUMENT_TOO_LARGE', phase: 'commit' },
    { status: 422, code: 'INVALID_UPDATE', phase: 'commit' },
  ] as const;
  const onBlocked = vi.fn();
  const onReceipt = vi.fn();
  let active: (typeof failures)[number] = failures[0];
  let error = new Error();
  const coordinator = new DocumentSyncCoordinator({
    outbox: f.outbox,
    getAccountId: () => 'a',
    transport: { upload: f.upload },
    createTicket: async (record) => {
      if (record.workspaceId === 'failed' && active.phase === 'ticket')
        throw error;
      return f.createTicket();
    },
    commit: async (record) => {
      if (record.workspaceId === 'failed') throw error;
      return {
        generation: 1,
        updateId: record.updateId,
        serverSeq: 1,
        stateHash: `sha256:${'a'.repeat(64)}`,
      };
    },
    onBlocked,
    onReceipt,
  });
  for (const [index, failure] of failures.entries()) {
    active = failure;
    error = Object.assign(new Error('Document rejected'), failure);
    const other = await f.outbox.freezeUpdate({
      accountId: 'a',
      workspaceId: 'other',
      generation: 1,
      updateId: `other-${index}`,
      bytes: new Uint8Array([4 + index]),
    });
    await expect(coordinator.resume('a')).rejects.toBe(error);
    expect(onBlocked).toHaveBeenCalledTimes(index + 1);
    expect(onBlocked).toHaveBeenLastCalledWith(
      expect.objectContaining({ operationId: first.operationId }),
      error,
    );
    expect(onReceipt).toHaveBeenCalledTimes(index + 1);
    expect(onReceipt).toHaveBeenLastCalledWith(
      expect.objectContaining({ operationId: other.operationId }),
      expect.objectContaining({ updateId: other.updateId }),
    );
    expect(await f.outbox.get(other.operationId)).toBeNull();
    expect(await f.outbox.get(first.operationId)).toMatchObject({
      bytes: first.bytes,
      sha256: first.sha256,
      state: failure.phase === 'ticket' ? 'frozen' : 'committing',
    });
    expect(await f.outbox.get(later.operationId)).toEqual(later);
  }
  await expect(coordinator.resume('a')).rejects.toBe(error);
  expect(onBlocked).toHaveBeenCalledTimes(4);
  expect(await f.outbox.get(later.operationId)).toEqual(later);
});

it('stops every document after each account or transient failure until recovery', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'first',
    bytes: new Uint8Array([1]),
  });
  const other = await f.outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'other',
    generation: 1,
    updateId: 'next',
    bytes: new Uint8Array([2]),
  });
  const coordinator = f.make();
  for (const [index, failure] of [
    { status: 401, code: 'UNAUTHORIZED' },
    { status: 403, code: 'AUTH_REQUEST_FORBIDDEN' },
    { status: 403 },
    { status: 408 },
    { status: 429 },
    { status: 503 },
    {},
  ].entries()) {
    const error = Object.assign(new Error('Unavailable'), failure);
    f.createTicket.mockRejectedValueOnce(error);
    await expect(coordinator.resume('a')).rejects.toBe(error);
    expect(await f.outbox.get(seed.operationId)).toEqual(seed);
    expect(await f.outbox.get(other.operationId)).toEqual(other);
    expect(f.upload).not.toHaveBeenCalled();
    expect(f.createTicket).toHaveBeenCalledTimes(index + 1);
  }
});

it('continues another document when a retained local blob cannot be read', async () => {
  const f = fixture();
  const unreadable = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'unreadable',
    bytes: new Uint8Array([1]),
  });
  const other = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'other',
    bytes: new Uint8Array([2]),
  });
  const error = new DOMException(
    'The object can not be found here.',
    'NotFoundError',
  );
  const get = f.outbox.get.bind(f.outbox);
  const read = vi
    .spyOn(f.outbox, 'get')
    .mockImplementation((operationId) =>
      operationId === unreadable.operationId
        ? Promise.reject(error)
        : get(operationId),
    );
  await expect(f.make().resume('a')).rejects.toBe(error);
  expect(f.createTicket).toHaveBeenCalledTimes(1);
  expect(f.upload).toHaveBeenCalledTimes(1);
  read.mockRestore();
  expect(await f.outbox.get(unreadable.operationId)).not.toBeNull();
  expect(await f.outbox.get(other.operationId)).toBeNull();
});

it('continues another document when storing a ticket cannot re-read its blob', async () => {
  const f = fixture();
  const unreadable = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'unreadable',
    bytes: new Uint8Array([1]),
  });
  const other = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'other',
    bytes: new Uint8Array([2]),
  });
  const error = new DOMException(
    'The object can not be found here.',
    'NotFoundError',
  );
  const setTransfer = f.outbox.setTransfer.bind(f.outbox);
  const write = vi
    .spyOn(f.outbox, 'setTransfer')
    .mockImplementation((operationId, transfer) =>
      operationId === unreadable.operationId
        ? Promise.reject(error)
        : setTransfer(operationId, transfer),
    );
  await expect(f.make().resume('a')).rejects.toBe(error);
  expect(f.createTicket).toHaveBeenCalledTimes(2);
  expect(f.upload).toHaveBeenCalledTimes(1);
  write.mockRestore();
  expect(await f.outbox.get(unreadable.operationId)).not.toBeNull();
  expect(await f.outbox.get(other.operationId)).toBeNull();
});

it('retries lost and invalid update receipts using one frozen upload', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const record = await outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'u',
    bytes: new Uint8Array([1, 2]),
  });
  const receipt = {
    generation: 1,
    updateId: 'u',
    serverSeq: 3,
    stateHash: `sha256:${'a'.repeat(64)}`,
  };
  const upload = vi.fn(async () => ({ uploadId: 'ticket' }));
  const commit = vi
    .fn()
    .mockRejectedValueOnce(new Error('Response lost'))
    .mockResolvedValue(receipt);
  const onReceipt = vi.fn();
  const make = () =>
    new DocumentSyncCoordinator({
      outbox,
      getAccountId: () => 'a',
      createTicket: async () => ({
        uploadId: 'ticket',
        url: 'https://server/rpc/uploads/ticket',
      }),
      transport: { upload },
      commit,
      onReceipt,
    });
  await expect(make().resume('a')).rejects.toThrow('Response lost');
  const pending = await outbox.get(record.operationId);
  expect(pending).toMatchObject({
    state: 'committing',
    bytes: record.bytes,
    sha256: record.sha256,
  });
  const resumed = make();
  for (const invalid of [
    { generation: 2 },
    { updateId: 'wrong' },
    { stateHash: 'wrong' },
  ]) {
    commit.mockResolvedValueOnce({ ...receipt, ...invalid });
    await expect(resumed.resume('a')).rejects.toThrow();
    expect(await outbox.get(record.operationId)).toEqual(pending);
    expect(onReceipt).not.toHaveBeenCalled();
  }

  await resumed.resume('a');
  expect(upload).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledTimes(5);
  for (const [value] of commit.mock.calls) {
    expect(value).toMatchObject({
      operationId: record.operationId,
      updateId: 'u',
      uploadId: 'ticket',
      bytes: record.bytes,
    });
  }
  expect(onReceipt).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ sha256: record.sha256, bytes: record.bytes }),
    receipt,
  );
  expect(await outbox.get(record.operationId)).toBeNull();
});

it('restarts at commit after a lost response, retaining exact seed identity through later edits', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1, 2]),
  });
  f.commit.mockRejectedValueOnce(new Error('Lost response'));
  await expect(f.make().resume('a')).rejects.toThrow('Lost response');
  expect((await f.outbox.get(seed.operationId))?.state).toBe('committing');
  const coordinator = f.make();
  await coordinator.enqueueUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'u1',
    bytes: new Uint8Array([3]),
  });
  await coordinator.enqueueUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'u2',
    bytes: new Uint8Array([4]),
  });
  expect((await f.outbox.get(seed.operationId))?.bytes).toEqual(
    new Uint8Array([1, 2]),
  );
  expect((await f.outbox.get(seed.operationId))?.sha256).toBe(seed.sha256);
  // Retry the seed alone; update ordering belongs to the realtime handoff task.
  f.commit.mockImplementation(async (record) =>
    record.kind === 'seed'
      ? {
          documentId: record.workspaceId,
          generation: 1,
          snapshotDigest: record.sha256,
        }
      : Promise.reject(new Error('Update queued')),
  );
  await coordinator.resume('a').catch(() => undefined);
  expect(
    f.upload.mock.calls.filter(
      ([record]) => record.operationId === seed.operationId,
    ),
  ).toHaveLength(1);
  expect(
    f.commit.mock.calls.filter(
      ([record]) => record.operationId === seed.operationId,
    ),
  ).toHaveLength(2);
  expect(await f.outbox.get(seed.operationId)).toBeNull();
});

it('coalesces concurrent resume and leaves another account untouched', async () => {
  const f = fixture();
  await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  const other = await f.outbox.freezeSeed({
    accountId: 'b',
    workspaceId: 'w',
    bytes: new Uint8Array([2]),
  });
  const coordinator = f.make();
  await Promise.all([
    coordinator.resume('a'),
    coordinator.resume('a'),
    coordinator.resume('a'),
  ]);
  expect(f.upload).toHaveBeenCalledTimes(1);
  expect(await f.outbox.get(other.operationId)).not.toBeNull();
  await expect(coordinator.resume('b')).rejects.toThrow();
});

it('keeps the ticket and frozen bytes after 401, resuming only when explicitly authenticated', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  f.upload.mockRejectedValueOnce(
    Object.assign(new Error('Expired session'), { status: 401 }),
  );
  const coordinator = f.make();
  await expect(coordinator.resume('a')).rejects.toThrow('Expired session');
  expect((await f.outbox.get(seed.operationId))?.uploadUrl).toContain(
    'staged-test',
  );
  await f.make().resume('a');
  expect(f.createTicket).toHaveBeenCalledTimes(1);
  expect(f.upload).toHaveBeenCalledTimes(2);
  expect(await f.outbox.get(seed.operationId)).toBeNull();
});

it('does not clear immutable bytes when a receipt refers to another snapshot', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  f.commit.mockResolvedValueOnce({
    documentId: 'w',
    generation: 1,
    snapshotDigest: 'wrong',
  });
  await expect(f.make().resume('a')).rejects.toThrow('receipt');
  expect((await f.outbox.get(seed.operationId))?.bytes).toEqual(seed.bytes);
  expect((await f.outbox.get(seed.operationId))?.state).toBe('committing');
});

it('settles an existing outcome only when its request digest matches the frozen bytes', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: Uint8Array.of(7),
  });
  const outcome = {
    status: 'existing',
    documentId: 'w',
    generation: 1,
    snapshotDigest: `sha256:${'a'.repeat(64)}`,
    requestDigest: `sha256:${seed.sha256}`,
  };
  const commit = vi
    .fn()
    .mockRejectedValueOnce(new Error('Lost response'))
    .mockResolvedValueOnce({
      ...outcome,
      requestDigest: `sha256:${'b'.repeat(64)}`,
    })
    .mockResolvedValue(outcome);
  const onReceipt = vi.fn();
  const make = () =>
    new DocumentSyncCoordinator({
      outbox: f.outbox,
      transport: { upload: f.upload },
      createTicket: f.createTicket,
      commit,
      onReceipt,
      getAccountId: () => 'a',
    });

  await expect(make().resume('a')).rejects.toThrow('Lost response');
  const retained = await f.outbox.get(seed.operationId);
  expect(retained).toMatchObject({ bytes: seed.bytes, state: 'committing' });

  const resumed = make();
  await expect(resumed.resume('a')).rejects.toThrow('receipt');
  expect(await f.outbox.get(seed.operationId)).toEqual(retained);
  expect(onReceipt).not.toHaveBeenCalled();

  await resumed.resume('a');
  expect(await f.outbox.get(seed.operationId)).toBeNull();
  expect(onReceipt).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ operationId: seed.operationId }),
    outcome,
  );
  expect(f.upload).toHaveBeenCalledTimes(1);
});

it('resumes the same ticket and operation after an interrupted transfer', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  f.upload.mockRejectedValueOnce(new Error('Offline'));
  await expect(f.make().resume('a')).rejects.toThrow('Offline');
  const pending = await f.outbox.get(seed.operationId);
  expect(pending?.uploadUrl).toBe('https://server/rpc/uploads/staged-test');
  await f.make().resume('a');
  expect(f.upload.mock.calls[0][0]).toEqual(f.upload.mock.calls[1][0]);
  expect(f.createTicket).toHaveBeenCalledTimes(1);
});

it.each(['transferring', 'committing'] as const)(
  'renews an expired %s ticket once while retaining frozen identity',
  async (state) => {
    const f = fixture();
    const seed = await f.outbox.freezeSeed({
      accountId: 'a',
      workspaceId: 'w',
      bytes: new Uint8Array([1, 2]),
    });
    await f.outbox.setTransfer(seed.operationId, {
      state,
      uploadId: 'expired',
      uploadUrl: 'https://server/rpc/uploads/expired',
    });
    if (state === 'transferring')
      f.upload.mockRejectedValueOnce(
        Object.assign(new Error('HEAD denied'), { status: 403 }),
      );
    f.commit.mockRejectedValueOnce(
      Object.assign(new Error('Expired ticket'), {
        status: 403,
        code: 'UPLOAD_ACCESS_DENIED',
      }),
    );
    await f.make().resume('a');
    expect(f.createTicket).toHaveBeenCalledTimes(1);
    expect(f.commit.mock.calls[0][0]).toMatchObject({
      operationId: seed.operationId,
      uploadId: 'expired',
    });
    expect(f.commit.mock.calls[1][0]).toMatchObject({
      operationId: seed.operationId,
      uploadId: 'staged-test',
      sha256: seed.sha256,
      bytes: seed.bytes,
    });
    expect(await f.outbox.get(seed.operationId)).toBeNull();
  },
);

it('retains the existing ticket across auth and ambiguous commit failures', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  const retained = await f.outbox.setTransfer(seed.operationId, {
    state: 'committing',
    uploadId: 'old',
    uploadUrl: 'https://server/rpc/uploads/old',
  });
  const coordinator = f.make();
  for (const [index, failure] of [
    { status: 401, code: 'UPLOAD_ACCESS_DENIED' },
    { status: 403, code: 'AUTH_REQUEST_FORBIDDEN' },
    { status: 403 },
  ].entries()) {
    const error = Object.assign(new Error('Denied'), failure);
    f.commit.mockRejectedValueOnce(error);
    await expect(coordinator.resume('a')).rejects.toBe(error);
    expect(f.commit).toHaveBeenCalledTimes(index + 1);
    expect(f.commit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        uploadId: 'old',
        operationId: seed.operationId,
      }),
      expect.any(AbortSignal),
    );
    expect(f.createTicket).not.toHaveBeenCalled();
    expect(f.upload).not.toHaveBeenCalled();
    expect(await f.outbox.get(seed.operationId)).toEqual(retained);
  }
});

it('bounds repeated ticket denial to one renewal per drain', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  await f.outbox.setTransfer(seed.operationId, {
    state: 'committing',
    uploadId: 'old',
    uploadUrl: 'https://server/rpc/uploads/old',
  });
  f.commit.mockRejectedValue(
    Object.assign(new Error('Denied'), {
      status: 403,
      code: 'UPLOAD_ACCESS_DENIED',
    }),
  );
  await expect(f.make().resume('a')).rejects.toThrow('Denied');
  expect(f.createTicket).toHaveBeenCalledTimes(1);
  expect(f.commit).toHaveBeenCalledTimes(2);
  expect((await f.outbox.get(seed.operationId))?.sha256).toBe(seed.sha256);
});

it('exposes exact commit error codes for renewal without conflating auth denial', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  const http = createDocumentSyncHttp({
    baseUrl: 'https://server',
    getAccountId: () => 'a',
    session: stubRequestSession(),
    fetch: vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'UPLOAD_ACCESS_DENIED' }), {
          status: 403,
        }),
    ),
  });
  await expect(
    http.commit(seed, new AbortController().signal),
  ).rejects.toMatchObject({ status: 403, code: 'UPLOAD_ACCESS_DENIED' });
});

it('retains the old ticket if renewal is denied by document authority', async () => {
  const f = fixture();
  const seed = await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  const old = await f.outbox.setTransfer(seed.operationId, {
    state: 'committing',
    uploadId: 'old',
    uploadUrl: 'https://server/rpc/uploads/old',
  });
  f.commit.mockRejectedValue(
    Object.assign(new Error('Expired ticket'), {
      status: 403,
      code: 'UPLOAD_ACCESS_DENIED',
    }),
  );
  f.createTicket.mockRejectedValue(
    Object.assign(new Error('Document access denied'), {
      status: 403,
      code: 'LOCAL_DOCUMENT_ACCESS_DENIED',
    }),
  );
  await expect(f.make().resume('a')).rejects.toThrow('Document access denied');
  expect(f.createTicket).toHaveBeenCalledTimes(1);
  expect(await f.outbox.get(seed.operationId)).toEqual(old);
  expect(f.upload).not.toHaveBeenCalled();
});

it('renews an update without changing its generation or update ID', async () => {
  const f = fixture();
  const update = await f.outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([2]),
    generation: 7,
    updateId: 'stable-update',
  });
  await f.outbox.setTransfer(update.operationId, {
    state: 'committing',
    uploadId: 'old',
    uploadUrl: 'https://server/rpc/uploads/old',
  });
  const commit = vi.fn(async (_record: typeof update) => ({
    generation: 7,
    updateId: 'stable-update',
    serverSeq: 12,
    stateHash: `sha256:${'a'.repeat(64)}`,
  }));
  commit.mockRejectedValueOnce(
    Object.assign(new Error('Expired ticket'), {
      status: 403,
      code: 'UPLOAD_ACCESS_DENIED',
    }),
  );
  const coordinator = new DocumentSyncCoordinator({
    outbox: f.outbox,
    transport: { upload: f.upload },
    createTicket: f.createTicket,
    commit,
    getAccountId: () => 'a',
  });
  await coordinator.resume('a');
  expect(commit.mock.calls[1][0]).toMatchObject({
    operationId: update.operationId,
    generation: 7,
    updateId: 'stable-update',
    bytes: update.bytes,
    sha256: update.sha256,
  });
  expect(await f.outbox.get(update.operationId)).toBeNull();
});

it('explicit recovery rechecks the retained origin and preserves bytes, ticket and IDs when edit is still denied', async () => {
  const { outbox, upload, commit, createTicket } = fixture();
  const record = await outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'old-update',
    bytes: new Uint8Array([1, 2]),
    origin: {
      endpoint: 'https://original.test',
      sessionId: 'original-session',
      linkId: 'original-link',
    },
  });
  const retained = await outbox.setTransfer(record.operationId, {
    uploadUrl: 'https://original.test/ticket',
    uploadId: 'original-ticket',
    state: 'committing',
  });
  const authorizeRecovery = vi.fn(async () => {
    throw Object.assign(new Error('View only'), { status: 403 });
  });
  const coordinator = new DocumentSyncCoordinator({
    outbox,
    transport: { upload },
    commit,
    createTicket,
    getAccountId: () => 'a',
    authorizeRecovery,
  });
  await expect(coordinator.retryDocument('a', 'w')).rejects.toThrow(
    'View only',
  );
  expect(authorizeRecovery).toHaveBeenCalledWith(retained);
  expect(await outbox.get(record.operationId)).toEqual(retained);
  expect(commit).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
});

it.each([false, true])(
  'workspace retry isolates a foreign unreadable blob without hiding its own failure (own blocked: %s)',
  async (ownBlocked) => {
    const f = fixture();
    const foreign = await f.outbox.freezeSeed({
      accountId: 'a',
      workspaceId: 'foreign',
      bytes: new Uint8Array([1]),
    });
    const own = await f.outbox.freezeSeed({
      accountId: 'a',
      workspaceId: 'w',
      bytes: new Uint8Array([2]),
    });
    const foreignFailure = new DOMException(
      'The object can not be found here.',
      'NotFoundError',
    );
    const ownFailure = Object.assign(
      new Error('Saved changes need edit access'),
      {
        status: 403,
        code: 'LOCAL_DOCUMENT_ACCESS_DENIED',
      },
    );
    const get = f.outbox.get.bind(f.outbox);
    const read = vi
      .spyOn(f.outbox, 'get')
      .mockImplementation((id) =>
        id === foreign.operationId ? Promise.reject(foreignFailure) : get(id),
      );
    const coordinator = new DocumentSyncCoordinator({
      outbox: f.outbox,
      getAccountId: () => 'a',
      authorizeRecovery: async () => undefined,
      createTicket: async (record) => {
        if (ownBlocked && record.workspaceId === 'w') throw ownFailure;
        return f.createTicket();
      },
      transport: { upload: f.upload },
      commit: f.commit,
    });
    try {
      const retry = coordinator.retryDocument('a', 'w');
      if (ownBlocked) await expect(retry).rejects.toBe(ownFailure);
      else await expect(retry).resolves.toBeUndefined();
      expect(
        (await f.outbox.listEntries('a')).map((entry) => entry.workspaceId),
      ).toEqual(ownBlocked ? ['foreign', 'w'] : ['foreign']);
      if (ownBlocked) expect(await get(own.operationId)).toMatchObject(own);
    } finally {
      read.mockRestore();
    }
    expect(await get(foreign.operationId)).toMatchObject(foreign);
  },
);

it('workspace retry still rejects an account-wide transport failure', async () => {
  const f = fixture();
  await f.outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'foreign',
    bytes: new Uint8Array([1]),
  });
  const failure = new Error('Network connection lost');
  const coordinator = new DocumentSyncCoordinator({
    outbox: f.outbox,
    getAccountId: () => 'a',
    authorizeRecovery: async () => undefined,
    createTicket: async () => {
      throw failure;
    },
    transport: { upload: f.upload },
    commit: f.commit,
  });
  await expect(coordinator.retryDocument('a', 'w')).rejects.toBe(failure);
  expect(await f.outbox.listEntries('a')).toHaveLength(1);
});

it('freezes a small realtime operation under its original origin without HTTP draining it, and recovers the exact bytes after ownership ends', async () => {
  const f = fixture();
  const coordinator = f.make();
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 7,
    updateId: 'small-original',
    bytes: new Uint8Array([4, 5]),
    origin: {
      endpoint: 'https://original.test',
      sessionId: 'original-session',
      linkId: 'original-link',
    },
  };
  await coordinator.freezeRealtimeUpdate(input);
  await coordinator.enqueueSeed({
    accountId: 'a',
    workspaceId: 'other',
    bytes: new Uint8Array([7]),
  });
  await coordinator.resume('a');
  const entries = await f.outbox.listEntries('a');
  expect(entries).toHaveLength(1);
  const record = await f.outbox.get(entries[0]!.operationId);
  expect(record).toMatchObject(input);
  expect(f.commit.mock.calls.map(([value]) => value.workspaceId)).toEqual([
    'other',
  ]);
  coordinator.releaseRealtimeUpdate(input);
  f.commit.mockResolvedValueOnce({
    generation: 7,
    updateId: input.updateId,
    serverSeq: 1,
    stateHash: `sha256:${'a'.repeat(64)}`,
  } as never);
  await coordinator.resume('a');
  expect(f.commit.mock.calls[1]![0]).toMatchObject(input);
  expect(await f.outbox.listEntries('a')).toEqual([]);
});

it('only a matching verified realtime receipt settles the frozen identity and leaves sibling bytes intact', async () => {
  const f = fixture();
  const coordinator = f.make();
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 7,
    updateId: 'first',
    bytes: new Uint8Array([4]),
  };
  await coordinator.freezeRealtimeUpdate(input);
  await coordinator.freezeRealtimeUpdate({
    ...input,
    updateId: 'second',
    bytes: new Uint8Array([5]),
  });
  const receipt = {
    generation: 7,
    updateId: 'first',
    serverSeq: 2,
    stateHash: `sha256:${'a'.repeat(64)}`,
  };
  await expect(
    coordinator.acknowledgeRealtimeUpdate(input, {
      ...receipt,
      updateId: 'wrong',
    }),
  ).rejects.toThrow();
  expect(await f.outbox.listEntries('a')).toHaveLength(2);
  await coordinator.acknowledgeRealtimeUpdate(input, receipt);
  const entries = await f.outbox.listEntries('a');
  expect(entries).toHaveLength(1);
  expect(await f.outbox.get(entries[0]!.operationId)).toMatchObject({
    updateId: 'second',
    bytes: new Uint8Array([5]),
  });
  expect(f.commit).not.toHaveBeenCalled();
});

it('discards an owned frozen realtime update a durable replacement carries, and only that one', async () => {
  const f = fixture();
  const coordinator = f.make();
  const input = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 7,
    updateId: 'held',
    bytes: new Uint8Array([4]),
  };
  await coordinator.freezeRealtimeUpdate(input);
  await coordinator.freezeRealtimeUpdate({
    ...input,
    updateId: 'merged',
    bytes: new Uint8Array([4, 5]),
  });
  await coordinator.discardRealtimeUpdate(input);
  await coordinator.discardRealtimeUpdate(input);
  const entries = await f.outbox.listEntries('a');
  expect(entries).toHaveLength(1);
  expect(await f.outbox.get(entries[0]!.operationId)).toMatchObject({
    updateId: 'merged',
  });
  expect(f.commit).not.toHaveBeenCalled();
});

it('R169 drains independently fenced session, link and endpoint records while the denied FIFO stays immutable', async () => {
  const f = fixture();
  const oldOrigin = {
    endpoint: 'https://original.test/',
    sessionId: 'old-session',
    linkId: 'old-link',
  };
  const originals = [];
  for (const updateId of ['old-first', 'old-second']) {
    const record = await f.outbox.freezeUpdate({
      accountId: 'a',
      workspaceId: 'w',
      generation: 7,
      updateId,
      bytes: new Uint8Array([updateId === 'old-first' ? 1 : 2]),
      origin: oldOrigin,
    });
    originals.push(
      await f.outbox.setTransfer(record.operationId, {
        uploadId: `original-${updateId}`,
        uploadUrl: `https://original.test/${updateId}`,
        state: 'committing',
      }),
    );
  }
  const originalSchedule = await f.outbox.listEntries('a');
  const fresh = await Promise.all(
    [
      { updateId: 'new-session', origin: { ...oldOrigin, sessionId: 'new' } },
      { updateId: 'new-link', origin: { ...oldOrigin, linkId: 'new' } },
      {
        updateId: 'new-endpoint',
        origin: { ...oldOrigin, endpoint: 'https://current.test/' },
      },
    ].map(({ updateId, origin }, i) =>
      f.outbox.freezeUpdate({
        accountId: 'a',
        workspaceId: 'w',
        generation: 7,
        updateId,
        bytes: new Uint8Array([10 + i]),
        origin,
      }),
    ),
  );
  const matching = await f.outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 7,
    updateId: 'new-matching-old',
    bytes: new Uint8Array([4]),
    origin: oldOrigin,
  });
  const matchingStored = await f.outbox.get(matching.operationId);
  const denied = Object.assign(new Error('Original source denied'), {
    status: 403,
    code: 'LOCAL_DOCUMENT_ACCESS_DENIED',
  });
  const attempted: string[] = [];
  const receipts: string[] = [];
  const coordinator = new DocumentSyncCoordinator({
    outbox: f.outbox,
    getAccountId: () => 'a',
    createTicket: f.createTicket,
    transport: { upload: f.upload },
    commit: async (record) => {
      attempted.push(record.updateId!);
      if (
        record.origin?.sessionId === oldOrigin.sessionId &&
        record.origin?.endpoint === oldOrigin.endpoint &&
        record.origin?.linkId === oldOrigin.linkId
      )
        throw denied;
      return {
        generation: 7,
        updateId: record.updateId,
        serverSeq: 9,
        stateHash: `sha256:${'a'.repeat(64)}`,
      };
    },
    onReceipt: (record) => {
      receipts.push(record.operationId);
    },
  });
  await expect(coordinator.resume('a')).rejects.toBe(denied);
  for (const original of originals)
    expect(await f.outbox.get(original.operationId)).toEqual(original);
  expect(await f.outbox.get(matching.operationId)).toEqual(matchingStored);
  expect((await f.outbox.listEntries('a')).slice(0, 2)).toEqual(
    originalSchedule,
  );
  expect(await coordinator.hasPendingRecovery('a', 'w')).toBe(true);
  expect(attempted[0]).toBe('old-first');
  expect(attempted.slice(1).sort()).toEqual([
    'new-endpoint',
    'new-link',
    'new-session',
  ]);
  expect(receipts.sort()).toEqual(
    fresh.map(({ operationId }) => operationId).sort(),
  );
  for (const record of fresh)
    expect(await f.outbox.get(record.operationId)).toBeNull();
});

it('R169 a held old realtime source fences its own FIFO without holding independent current recovery', async () => {
  const f = fixture();
  const coordinator = f.make();
  const old = {
    accountId: 'a',
    workspaceId: 'w',
    generation: 7,
    updateId: 'old-held',
    bytes: new Uint8Array([1]),
    origin: { endpoint: 'https://server/', sessionId: 'old', linkId: 'old' },
  };
  await coordinator.freezeRealtimeUpdate(old);
  const held = (await f.outbox.list('a'))[0]!;
  const matching = await f.outbox.freezeUpdate({
    ...old,
    updateId: 'old-later',
    bytes: new Uint8Array([2]),
  });
  const current = await f.outbox.freezeUpdate({
    ...old,
    updateId: 'current',
    bytes: new Uint8Array([3]),
    origin: { ...old.origin, sessionId: 'new' },
  });
  const matchingStored = await f.outbox.get(matching.operationId);
  const schedule = (await f.outbox.listEntries('a')).slice(0, 2);
  f.commit.mockImplementation(async (record) => ({
    generation: record.generation!,
    updateId: record.updateId!,
    serverSeq: 1,
    stateHash: `sha256:${'a'.repeat(64)}`,
  }));
  await coordinator.resume('a');
  expect(await f.outbox.get(held.operationId)).toEqual(held);
  expect(await f.outbox.get(matching.operationId)).toEqual(matchingStored);
  expect((await f.outbox.listEntries('a')).slice(0, 2)).toEqual(schedule);
  expect(f.commit.mock.calls.map(([record]) => record.updateId)).toEqual([
    'current',
  ]);
  expect(await f.outbox.get(current.operationId)).toBeNull();
});

it('distinguishes a refused update from access denial while retaining its immutable bytes', async () => {
  const f = fixture();
  const record = await f.outbox.freezeUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'refused',
    bytes: new Uint8Array([1]),
  });
  const commit = vi.fn();
  const onBlocked = vi.fn();
  const coordinator = new DocumentSyncCoordinator({
    outbox: f.outbox,
    getAccountId: () => 'a',
    transport: { upload: f.upload },
    createTicket: f.createTicket,
    commit,
    onBlocked,
  });
  const refusals = [
    { status: 422, code: 'UPDATE_REJECTED', rejected: true },
    { status: 422, code: 'PROTECTED_WORKSPACE_ROOT_VIOLATION', rejected: true },
    { status: 403, code: 'LOCAL_DOCUMENT_ACCESS_DENIED', rejected: false },
  ];
  for (const [index, { rejected, ...failure }] of refusals.entries()) {
    const error = Object.assign(new Error('Document rejected'), failure);
    commit.mockRejectedValueOnce(error);
    const reported = await coordinator
      .resume('a')
      .catch((reason: unknown) => reason);
    expect(onBlocked).toHaveBeenCalledTimes(index + 1);
    expect(onBlocked).toHaveBeenLastCalledWith(
      expect.objectContaining({ operationId: record.operationId }),
      reported,
    );
    if (rejected) {
      expect(reported).toBeInstanceOf(DocumentUpdateRejectedError);
      expect(reported).toMatchObject({
        source: 'server',
        reason: failure.code,
        cause: error,
      });
    } else {
      expect(reported).toBe(error);
    }
    expect(await f.outbox.get(record.operationId)).toMatchObject({
      updateId: record.updateId,
      bytes: record.bytes,
      sha256: record.sha256,
    });
  }
  expect(f.upload).toHaveBeenCalledTimes(1);
});
