import { expect, vi, afterEach } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { computeImageHash, encodeStoredImageRef } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceDoc, installWorkspaceImageStoreProvider } from '../../../src';
afterEach(() => installWorkspaceImageStoreProvider(null));

it('can rebuild an explicitly isolated snapshot without selecting the hosted image provider', async () => {
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: 'isolated-copy',
    imageStore: null,
  });
  const provider = vi.fn(() => null);
  let copy: WorkspaceDoc | undefined;
  try {
    installWorkspaceImageStoreProvider(provider);
    copy = await WorkspaceDoc.createEphemeralFromSnapshot(
      source.captureSnapshot(),
      { imageStore: null },
    );
    expect(provider).not.toHaveBeenCalled();
  } finally {
    await copy?.destroy();
    await source.destroy();
  }
});

it.prop(
  [
    fc.array(fc.uint8Array({ minLength: 1, maxLength: 64 }), {
      minLength: 1,
      maxLength: 5,
    }),
  ],
  { numRuns: 40 },
)(
  'embeds every referenced external body without mutating the original state',
  async (bodies) => {
    const stored = new Map<string, Uint8Array>();
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'portable',
      imageStore: {
        peek: () => null,
        put: (key, bytes) => {
          stored.set(key, bytes.slice());
        },
        load: async (key) => stored.get(key) ?? null,
      },
    });
    let copy: WorkspaceDoc | undefined;
    try {
      for (const bytes of bodies) {
        const key = computeImageHash(bytes);
        doc.addImage(key, bytes);
        doc
          .getPages()[0]!
          .sceneGraph.addNode(
            createNode('image', { image: { src: key, fit: 'cover' } }),
          );
      }
      const before = doc.captureSnapshot().update;
      copy = await WorkspaceDoc.createEphemeralFromSnapshot(
        await doc.captureEmbeddedSnapshot(),
      );
      expect(doc.captureSnapshot().update).toEqual(before);
      for (const bytes of bodies)
        expect(await copy.loadImage(computeImageHash(bytes))).toEqual(bytes);
    } finally {
      await copy?.destroy();
      await doc.destroy();
    }
  },
);

it.prop([fc.uint8Array({ minLength: 1, maxLength: 8 })], { numRuns: 20 })(
  'keeps a captured legacy image marker when the live alias changes during an earlier body read',
  async (changed) => {
    const a = new Uint8Array([1]),
      b = new Uint8Array([2]);
    const firstKey = computeImageHash(a),
      secondKey = computeImageHash(b);
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reading = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'portable-race',
      imageStore: {
        peek: () => null,
        put: () => {},
        load: async (key) => {
          if (key === firstKey) {
            entered();
            await gate;
            return a;
          }
          return key === secondKey ? b : null;
        },
      },
    });
    let copy: WorkspaceDoc | undefined;
    try {
      const images = doc.ydoc.getMap<Uint8Array>('images');
      images.set('legacy-a', encodeStoredImageRef(firstKey));
      images.set('legacy-b', encodeStoredImageRef(secondKey));
      const capturing = doc.captureEmbeddedSnapshot();
      await reading;
      doc.addImage('legacy-b', changed);
      release();
      copy = await WorkspaceDoc.createEphemeralFromSnapshot(await capturing);
      expect(await copy.loadImage('legacy-b')).toEqual(b);
      expect(doc.getImage('legacy-b')).toEqual(changed);
    } finally {
      release();
      await copy?.destroy();
      await doc.destroy();
    }
  },
);
