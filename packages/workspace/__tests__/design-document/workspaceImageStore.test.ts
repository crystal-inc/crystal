import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { computeImageHash, encodeStoredImageRef } from '@repo/shared';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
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

  it.each(['portable', 'recovery'] as const)('recognizes a missing override image on the first %s capture with a cold library page', async (purpose) => {
    const source = await WorkspaceDoc.createEphemeral({ workspaceId: 'cold-library' });
    let compact: WorkspaceDoc | undefined;
    try {
      const canvas = source.getPages()[0]!;
      const library = source.getPage(source.addPage('Library'))!;
      const variant = createNode('frame', { componentVariant: { coordinates: {} } });
      const set = createNode('frame', {
        componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      });
      const photo = componentLayerId('photo');
      const image = createNode('image', {
        componentLayer: { id: photo },
        image: { src: 'original', fit: 'fill' },
      });
      const instance = createInstanceNode({
        componentSetId: set.id,
        variantId: variant.id,
        transform: variant.components.transform,
      });
      instance.components.instanceOverrides = {
        properties: [{
          layerPath: [photo],
          property: { kind: 'component-field', component: 'image', path: ['src'] },
          value: { kind: 'value', value: 'alternate' },
        }],
      };
      await source.atomic('Set up cross-page instance', () => {
        library.sceneGraph.addNode(set);
        library.sceneGraph.addNode(variant, set.id);
        library.sceneGraph.addNode(image, variant.id);
        canvas.sceneGraph.addNode(instance);
        source.addImage('original', bytes);
      });
      compact = await WorkspaceDoc.createCompactFromWorkspace(source, {
        eagerPages: false,
        firstPageId: canvas.id,
      });
      expect(compact.getPage(library.id)!.isSceneGraphLoaded).toBe(false);
      if (purpose === 'portable') {
        await expect(compact.captureEmbeddedSnapshot()).rejects.toThrow("Image 'alternate' is unavailable");
      } else {
        expect((await compact.captureRecoverySnapshot()).missingOverrideImages).toEqual(['alternate']);
      }
    } finally {
      await compact?.destroy();
      await source.destroy();
    }
  });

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
