import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';

it('freezes a seed once and survives restart without sharing mutable byte arrays', async () => {
  const indexedDB = new IDBFactory();
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const bytes = new TextEncoder().encode('abc');
  const frozen = await outbox.freezeSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes,
  });
  bytes.fill(0);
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
