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

  it.each(['yjs', 'compact'] as const)(
    'preserves imported missing-image provenance on %s and stops trusting it after repair',
    async (backend) => {
      const { store, held } = memoryStore();
      const source = await WorkspaceDoc.createEphemeral({
        workspaceId: 'placeholder',
        backend,
        imageStore: store,
      });
      let reopened: WorkspaceDoc | undefined;
      try {
        const removed = 'no-longer-used';
        source.recordImportedImagePlaceholders([key, removed], 'required');
        const graph = source.getPages()[0]!.sceneGraph;
        const photo = createNode('image', { image: { src: key, fit: 'fill' } });
        const old = createNode('image', {
          image: { src: removed, fit: 'fill' },
        });
        graph.addNode(photo);
        graph.addNode(old);
        graph.removeNode(old.id);
        const file = await source.captureRecoverySnapshot();
        expect(file.missingOverrideImages).toEqual([key]);
        await expect(source.captureEmbeddedSnapshot()).rejects.toThrow(key);
        reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
          file.snapshot,
          { imageStore: store },
        );
        expect(reopened.isImportedImagePlaceholder(key, 'required')).toBe(true);
        await expect(
          atomicWithBinaryResources(
            reopened,
            'Rejected repair',
            {
              fonts: [],
              images: [{ id: key, bytes }],
            },
            () => {
              throw Error('Rejected');
            },
          ),
        ).rejects.toThrow('Rejected');
        expect(reopened.ydoc.getMap('images').has(key)).toBe(false);
        held.clear();
        expect(
          (await reopened.captureRecoverySnapshot()).missingOverrideImages,
        ).toEqual([key]);
        reopened.addImage(key, bytes);
        expect(
          (await reopened.captureRecoverySnapshot()).missingOverrideImages,
        ).toEqual([]);
        held.clear();
        await expect(reopened.captureRecoverySnapshot()).rejects.toThrow(key);
        expect(reopened.isImportedImagePlaceholder(key, 'required')).toBe(
          false,
        );
      } finally {
        await reopened?.destroy();
        await source.destroy();
      }
    },
  );

  it('merges independent imported references and keeps them when a Yjs workspace is converted to Compact', async () => {
    const source = await WorkspaceDoc.createEphemeral({
      workspaceId: 'merged-images',
      imageStore: null,
    });
    const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
      source.captureSnapshot(),
      { imageStore: null },
    );
    let compact: WorkspaceDoc | undefined;
    try {
      source.recordImportedImagePlaceholders(['__proto__'], 'required');
      const link = 'https://example.org/photo.png';
      peer.recordImportedImagePlaceholders([link], 'linked');
      Y.applyUpdate(source.ydoc, peer.captureSnapshot().update);
      compact = await WorkspaceDoc.createCompactFromWorkspace(source);
      for (const doc of [source, compact]) {
        expect(doc.isImportedImagePlaceholder('__proto__', 'required')).toBe(
          true,
        );
        expect(doc.isImportedImagePlaceholder(link, 'linked')).toBe(true);
        expect(doc.isImportedImagePlaceholder(link, 'required')).toBe(false);
      }
    } finally {
      await compact?.destroy();
      await peer.destroy();
      await source.destroy();
    }
  });

  it.each(['portable', 'recovery'] as const)(
    'recognizes a missing override image on the first %s capture with a cold library page',
    async (purpose) => {
      const source = await WorkspaceDoc.createEphemeral({
        workspaceId: 'cold-library',
      });
      let compact: WorkspaceDoc | undefined;
      try {
        const canvas = source.getPages()[0]!;
        const library = source.getPage(source.addPage('Library'))!;
        const variant = createNode('frame', {
          componentVariant: { coordinates: {} },
        });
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
          properties: [
            {
              layerPath: [photo],
              property: {
                kind: 'component-field',
                component: 'image',
                path: ['src'],
              },
              value: { kind: 'value', value: 'alternate' },
            },
          ],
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
          await expect(compact.captureEmbeddedSnapshot()).rejects.toThrow(
            "Image 'alternate' is unavailable",
          );
        } else {
          expect(
            (await compact.captureRecoverySnapshot()).missingOverrideImages,
          ).toEqual(['alternate']);
        }
      } finally {
        await compact?.destroy();
        await source.destroy();
      }
    },
  );

  it('routes SHA-256 and legacy images to the right store for direct and atomic writes', async () => {
    const { store, held, puts } = memoryStore();
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'w-store-routing',
    });
    const reopened = new Y.Doc();
    try {
      doc.addImage(key, bytes);
      expect(held.get(key)).toEqual(bytes);
      expect(doc.getImage(key)).toEqual(bytes);
      expect(puts).toEqual([key]);
      Y.applyUpdate(reopened, Y.encodeStateAsUpdate(doc.ydoc));
      expect(reopened.getMap('images').size).toBe(0);

      doc.addImage(legacy, bytes);
      expect(puts).toEqual([key]);
      expect(doc.ydoc.getMap('images').get(legacy)).toEqual(bytes);
      expect(await doc.loadImage(legacy)).toEqual(bytes);

      const pasted = new Uint8Array([137, 80, 78, 71, 4, 5, 6]);
      const pastedKey = computeImageHash(pasted);
      const pastedLegacy = 'b'.repeat(40);
      await atomicWithBinaryResources(
        doc,
        'Paste',
        {
          fonts: [],
          images: [
            { id: pastedKey, bytes: pasted },
            { id: pastedLegacy, bytes: pasted },
          ],
        },
        () => undefined,
      );
      expect(puts).toEqual([key, pastedKey]);
      expect([...doc.ydoc.getMap('images').keys()]).toEqual([
        legacy,
        pastedLegacy,
      ]);
      expect(doc.ydoc.getMap('images').get(pastedLegacy)).toEqual(pasted);
    } finally {
      reopened.destroy();
      await doc.destroy();
    }
  });

  it('loads an image another client stored', async () => {
    const remote = new Map([[key, bytes]]);
    const { store } = memoryStore(remote);
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'w-store-3',
    });
    expect(doc.getImage(key)).toBeNull();
    expect(await doc.loadImage(key)).toEqual(bytes);
    expect(doc.getImage(key)).toEqual(bytes);
    await doc.destroy();
  });

  it('keeps every image in the document when no store is installed', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'w-store-5',
    });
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
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'w-moved-1',
    });
    doc.ydoc
      .getMap<Uint8Array>('images')
      .set(legacy, encodeStoredImageRef(key));
    expect(doc.hasImage(legacy)).toBe(true);
    expect(doc.getImage(legacy)).toBeNull();
    expect(await doc.loadImage(legacy)).toEqual(bytes);
    expect(doc.getImage(legacy)).toEqual(bytes);
    await doc.destroy();
  });

  it('restores the marker, not nothing, when an action that overwrote it rolls back', async () => {
    const { store } = memoryStore();
    installWorkspaceImageStoreProvider(() => store);
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'w-moved-2',
    });
    const marker = encodeStoredImageRef(key);
    doc.ydoc.getMap<Uint8Array>('images').set(legacy, marker);
    await expect(
      atomicWithBinaryResources(
        doc,
        'Paste',
        { fonts: [], images: [{ id: legacy, bytes }] },
        () => {
          throw new Error('rejected');
        },
      ),
    ).rejects.toThrow();
    expect(doc.ydoc.getMap('images').get(legacy)).toEqual(marker);
    await doc.destroy();
  });
});
