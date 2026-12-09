import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { DocumentSyncOutbox } from '@/features/editor/core/workspace/documentSync/outbox';
import { DocumentSyncCoordinator } from '@/features/editor/core/workspace/documentSync/documentSyncCoordinator';

const image = new Uint8Array([137, 80, 78, 71, 9, 9, 9]);
const key = computeImageHash(image);

function coordinator(
  outbox: DocumentSyncOutbox,
  options: { existing?: boolean; commitImage?: () => Promise<void> } = {},
) {
  const sent: string[] = [];
  const instance = new DocumentSyncCoordinator({
    outbox,
    getAccountId: () => 'a',
    createTicket: async (record) =>
      record.kind === 'image' && options.existing
        ? { existing: true as const }
        : { uploadId: 'ticket', url: '/ticket' },
    transport: { upload: async () => ({ uploadId: 'ticket' }) },
    commit: async (record) => {
      sent.push(
        record.kind === 'image'
          ? `image:${record.updateId}`
          : `${record.kind}:${record.updateId ?? ''}`,
      );
      if (record.kind === 'image') {
        await options.commitImage?.();
        return {
          key: record.updateId,
          byteLength: record.byteLength,
          mediaType: 'image/png',
        };
      }
      if (record.kind === 'seed')
        return {
          documentId: record.workspaceId,
          generation: 1,
          snapshotDigest: `sha256:${record.sha256}`,
        };
      return {
        generation: 1,
        updateId: record.updateId,
        serverSeq: 1,
        stateHash: `sha256:${'0'.repeat(64)}`,
      };
    },
  });
  return { instance, sent };
}

it('publishes an image before the seed and updates that name it', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const { instance, sent } = coordinator(outbox);
  await instance.enqueueSeed({
    accountId: 'a',
    workspaceId: 'w',
    bytes: new Uint8Array([1]),
  });
  // Enqueued after the seed in time, but every key the seed names must already be on the server.
  const queued = instance.enqueueImage({
    accountId: 'a',
    workspaceId: 'w',
    key,
    bytes: image,
  });
  await instance.enqueueUpdate({
    accountId: 'a',
    workspaceId: 'w',
    generation: 1,
    updateId: 'u1',
    bytes: new Uint8Array([2]),
  });
  await queued;
  await instance.resume('a');
  expect(sent).toEqual([`image:${key}`, 'seed:', 'update:u1']);
  expect(await outbox.listEntries('a')).toEqual([]);
});

it('skips the upload when the server already holds the image', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const { instance, sent } = coordinator(outbox, { existing: true });
  await instance.enqueueImage({
    accountId: 'a',
    workspaceId: 'w',
    key,
    bytes: image,
  });
  await instance.whenImagesPublished('a', 'w');
  expect(sent).toEqual([]);
  expect(await outbox.listEntries('a')).toEqual([]);
});

it('freezes the same image once', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const { instance } = coordinator(outbox);
  await instance.enqueueImage({
    accountId: 'a',
    workspaceId: 'w',
    key,
    bytes: image,
  });
  await instance.enqueueImage({
    accountId: 'a',
    workspaceId: 'w',
    key,
    bytes: image,
  });
  expect(
    (await outbox.listEntries('a')).filter((entry) => entry.kind === 'image'),
  ).toHaveLength(1);
});

it('holds a realtime update until the images queued before it are published', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { instance } = coordinator(outbox, { commitImage: () => gate });
  void instance.enqueueImage({
    accountId: 'a',
    workspaceId: 'w',
    key,
    bytes: image,
  });
  let published = false;
  const waiting = instance
    .whenImagesPublished('a', 'w')
    .then(() => (published = true));
  await vi.waitFor(async () =>
    expect((await outbox.listEntries('a')).length).toBe(1),
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(published).toBe(false);
  release();
  await waiting;
  expect(published).toBe(true);
});

it('waits for images an earlier session left in the outbox', async () => {
  const indexedDB = new IDBFactory();
  await new DocumentSyncOutbox({ indexedDB }).freezeImage({
    accountId: 'a',
    workspaceId: 'w',
    key,
    bytes: image,
  });
  const outbox = new DocumentSyncOutbox({ indexedDB });
  const { instance, sent } = coordinator(outbox);
  await instance.whenImagesPublished('a', 'w');
  expect(sent).toEqual([`image:${key}`]);
});

it('refuses an image whose bytes do not hash to its key', async () => {
  const outbox = new DocumentSyncOutbox({ indexedDB: new IDBFactory() });
  const { instance, sent } = coordinator(outbox);
  await instance.enqueueImage({
    accountId: 'a',
    workspaceId: 'w',
    key: 'f'.repeat(64),
    bytes: image,
  });
  await instance.resume('a').catch(() => undefined);
  expect(sent).toEqual([]);
  expect(await outbox.listEntries('a')).toHaveLength(1);
});
