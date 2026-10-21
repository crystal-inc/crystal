import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { computeImageHash, encodeStoredImageRef } from '@repo/shared';
import {
  WorkspaceDoc,
  atomicWithBinaryResources,
  installWorkspaceImageStoreProvider,
  type WorkspaceImageStore,
} from '../../src';

function memoryStore(remote = new Map<string, Uint8Array>()) {
  const held = new Map<string, Uint8Array>();
  const puts: string[] = [];
  const store: WorkspaceImageStore = {
    peek: (key) => held.get(key) ?? null,
    put(key, bytes) {
      puts.push(key);
      held.set(key, bytes);
    },
    async load(key) {
      const bytes = held.get(key) ?? remote.get(key) ?? null;
      if (bytes) held.set(key, bytes);
      return bytes;
    },
  };
  return { store, held, puts, remote };
}

const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const key = computeImageHash(bytes);
const legacy = 'a'.repeat(40);

describe('workspace image store', () => {
  afterEach(() => installWorkspaceImageStoreProvider(null));

  it('keeps SHA-256-keyed images out of the document', async () => {
    const { store, held } = memoryStore();
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-store-1' });
    doc.addImage(key, bytes);
    expect(held.get(key)).toEqual(bytes);
    expect(doc.getImage(key)).toEqual(bytes);
    const state = Y.encodeStateAsUpdate(doc.ydoc);
    
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, state);
    expect(reopened.getMap('images').size).toBe(0);
    await doc.destroy();
  });

  it('keeps legacy keys in the document and reads them from there', async () => {
    const { store, puts } = memoryStore();
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-store-2' });
    doc.addImage(legacy, bytes);
    expect(puts).toEqual([]);
    expect(doc.ydoc.getMap('images').get(legacy)).toEqual(bytes);
    expect(await doc.loadImage(legacy)).toEqual(bytes);
    await doc.destroy();
  });

  it('loads an image another client stored', async () => {
    const remote = new Map([[key, bytes]]);
    const { store } = memoryStore(remote);
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-store-3' });
    expect(doc.getImage(key)).toBeNull();
    expect(await doc.loadImage(key)).toEqual(bytes);
    expect(doc.getImage(key)).toEqual(bytes);
    await doc.destroy();
  });

  it('routes images staged by an atomic action to the store', async () => {
    const { store, puts } = memoryStore();
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-store-4' });
    await atomicWithBinaryResources(doc, 'Paste', { fonts: [], images: [{ id: key, bytes }, { id: legacy, bytes }] }, () => undefined);
    expect(puts).toEqual([key]);
    expect([...doc.ydoc.getMap('images').keys()]).toEqual([legacy]);
    await doc.destroy();
  });

  it('keeps every image in the document when no store is installed', async () => {
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-store-5' });
    doc.addImage(key, bytes);
    expect(doc.ydoc.getMap('images').get(key)).toEqual(bytes);
    await doc.destroy();
  });
});

describe('images moved out of the document', () => {
  afterEach(() => installWorkspaceImageStoreProvider(null));

  it('resolves a legacy key whose entry now names stored bytes', async () => {
    const remote = new Map([[key, bytes]]);
    const { store } = memoryStore(remote);
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-moved-1' });
    doc.ydoc.getMap<Uint8Array>('images').set(legacy, encodeStoredImageRef(key));
    expect(doc.hasImage(legacy)).toBe(true);
    expect(doc.getImage(legacy)).toBeNull();
    expect(await doc.loadImage(legacy)).toEqual(bytes);
    expect(doc.getImage(legacy)).toEqual(bytes);
    await doc.destroy();
  });

  it('restores the marker, not nothing, when an action that overwrote it rolls back', async () => {
    const { store } = memoryStore();
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({ workspaceId: 'w-moved-2' });
    const marker = encodeStoredImageRef(key);
    doc.ydoc.getMap<Uint8Array>('images').set(legacy, marker);
    await expect(
      atomicWithBinaryResources(doc, 'Paste', { fonts: [], images: [{ id: legacy, bytes }] }, () => {
        throw new Error('rejected');
      }),
    ).rejects.toThrow();
    expect(doc.ydoc.getMap('images').get(legacy)).toEqual(marker);
    await doc.destroy();
  });
});
