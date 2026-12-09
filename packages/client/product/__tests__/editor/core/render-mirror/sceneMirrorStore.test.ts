import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { SceneMirrorRecording } from '@repo/renderer/render-core/mirror';
import { openSceneMirrorStore } from '@/features/editor/core/render-mirror/sceneMirrorStore';

const recording = (byte: number): SceneMirrorRecording => ({
  wireVersion: 12,
  bulk: new Uint8Array([byte]),
  deltas: [],
  fonts: [],
  assets: [],
  background: null,
  byteLength: 1,
});
const frame = { x: 0, y: 0, width: 800, height: 600 };

describe('openSceneMirrorStore', () => {
  it('releases its connection when application storage is deleted', async () => {
    const indexedDB = new IDBFactory();
    const name = 'scene-mirror-lifecycle';
    const store = openSceneMirrorStore({ accountId: 'a', indexedDB, name });
    await store.write({
      workspaceId: 'w',
      pageId: 'p',
      savedAt: 1,
      recording: recording(7),
    });
    try {
      await expect(
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
          request.onblocked = () =>
            reject(new Error('Scene mirror store blocked storage deletion'));
        }),
      ).resolves.toBeUndefined();
      expect(await store.read('w')).toBeNull();
      await store.write({
        workspaceId: 'w',
        pageId: 'p',
        savedAt: 2,
        recording: recording(8),
      });
      expect(await indexedDB.databases()).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('reads back what it kept, for the account that kept it only', async () => {
    const indexedDB = new IDBFactory();
    const mine = openSceneMirrorStore({ accountId: 'a', indexedDB });
    const theirs = openSceneMirrorStore({ accountId: 'b', indexedDB });
    await mine.write({
      workspaceId: 'w',
      pageId: 'p',
      savedAt: 1,
      recording: recording(7),
      frame,
    });
    expect((await mine.read('w'))?.recording.bulk).toEqual(new Uint8Array([7]));
    expect(await theirs.read('w')).toBeNull();
    mine.close();
    theirs.close();
  });

  it('keeps a row release 1.0.0 skips rather than shows through no camera', async () => {
    const indexedDB = new IDBFactory();
    const store = openSceneMirrorStore({ accountId: 'a', indexedDB });
    await store.write({ workspaceId: 'w', pageId: 'p', savedAt: 1, recording: recording(7), frame });
    const row = (await store.read('w'))?.recording as unknown as Record<string, unknown>;
    expect(row.viewport).toBeNull();
    store.close();
  });

  it('keeps only the most recent pictures of an account', async () => {
    const indexedDB = new IDBFactory();
    const store = openSceneMirrorStore({ accountId: 'a', indexedDB, kept: 2 });
    for (const [index, workspaceId] of ['w1', 'w2', 'w3'].entries()) {
      await store.write({
        workspaceId,
        pageId: 'p',
        savedAt: index,
        recording: recording(index),
        frame,
      });
    }
    expect(await store.read('w1')).toBeNull();
    expect((await store.read('w2'))?.savedAt).toBe(1);
    expect((await store.read('w3'))?.savedAt).toBe(2);
    store.close();
  });
});
