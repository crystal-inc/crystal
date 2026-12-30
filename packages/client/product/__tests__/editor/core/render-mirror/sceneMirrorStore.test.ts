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

  const still = {
    pageId: 'p',
    firstPage: true,
    savedAt: 3,
    camera: { x: 1, y: 2, scale: 0.5 },
    frame,
    canvasColor: 0x0b0c10,
    width: 2,
    height: 1,
    pixels: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
  };

  it('keeps a still beside the recording, and either without the other', async () => {
    const indexedDB = new IDBFactory();
    const store = openSceneMirrorStore({ accountId: 'a', indexedDB });
    const theirs = openSceneMirrorStore({ accountId: 'b', indexedDB });
    const mirror = {
      workspaceId: 'w',
      pageId: 'p',
      savedAt: 4,
      recording: recording(7),
      frame,
    };
    await store.writeStill('w', still);
    expect(await store.readStill('w')).toEqual(still);
    expect(await store.read('w')).toBeNull();
    expect(await theirs.readStill('w')).toBeNull();
    // The recording is saved later than the still of the same scene.
    await store.write(mirror);
    expect(await store.readStill('w')).toEqual(still);
    await store.writeStill('w', null);
    expect(await store.readStill('w')).toBeNull();
    expect((await store.read('w'))?.recording.bulk).toEqual(
      new Uint8Array([7]),
    );
    store.close();
    theirs.close();
  });

  it('counts stills among the files it keeps, and refuses a damaged one', async () => {
    const indexedDB = new IDBFactory();
    const store = openSceneMirrorStore({ accountId: 'a', indexedDB, kept: 2 });
    for (const [savedAt, workspaceId] of ['w1', 'w2', 'w3'].entries())
      await store.writeStill(workspaceId, { ...still, savedAt });
    expect(await store.readStill('w1')).toBeNull();
    expect(await store.readStill('w3')).toEqual({ ...still, savedAt: 2 });
    await store.writeStill('w3', { ...still, savedAt: 9, width: 3 });
    expect(await store.readStill('w3')).toBeNull();
    const { canvasColor: _missing, ...colourless } = still;
    await store.writeStill('w3', { ...colourless, savedAt: 9 } as typeof still);
    expect(await store.readStill('w3')).toBeNull();
    store.close();
  });
});
