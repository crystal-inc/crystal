import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { createNode, readPlainText } from '@repo/engine/nodes';
import {
  WorkspaceDoc,
  installWorkspaceImageStoreProvider,
} from '@repo/workspace';
import { createLocalImageStore } from '@/features/local-library/localImageStore';
import { stageRasterImage } from '@/features/editor/core/images/stageImage';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { pngHeader } from '@test/shared/images/_imageBytes';

const bodies = [new Uint8Array([1, 0, 255]), new Uint8Array([2, 0, 255])];
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  installWorkspaceImageStoreProvider(null);
  for (const close of cleanup.splice(0)) await close();
});
async function open(lib = localLibraryFixture()) {
  const images = createLocalImageStore(lib.values, 'same-id');
  const doc = await WorkspaceDoc.open({
    workspaceId: 'same-id',
    storage: lib.storage.forDocument('same-id'),
    imageStore: images,
  });
  doc.setPersistencePreparation(images);
  await doc.flushPersistence();
  cleanup.push(async () => {
    await images.flush();
    await doc.destroy();
    images.dispose();
  });
  return { lib, images, doc };
}
describe('native external images', () => {
  it('rejects a corrupt resource body before publishing it into memory', async () => {
    const lib = localLibraryFixture();
    const images = createLocalImageStore(lib.values, 'same-id');
    const hash = computeImageHash(bodies[0]!);
    vi.spyOn(lib.values, 'get').mockResolvedValueOnce(bodies[1]);
    await expect(images.load(hash)).rejects.toThrow('checksum');
    expect(images.peek(hash)).toBeNull();

    const written = vi.spyOn(lib.values, 'put');
    images.put(hash, bodies[1]!);
    await expect(images.flush()).rejects.toThrow('checksum');
    expect(written).not.toHaveBeenCalled();
    expect(images.peek(hash)).toBeNull();
    expect(images.pending()).toBe(false);
    images.dispose();
  });

  it('checks each body it writes or reads with the native digest', async () => {
    const lib = localLibraryFixture();
    const writer = createLocalImageStore(lib.values, 'same-id');
    const reader = createLocalImageStore(lib.values, 'same-id');
    const hash = computeImageHash(bodies[0]!);
    const digest = vi.spyOn(crypto.subtle, 'digest');
    writer.put(hash, bodies[0]!);
    expect(writer.peek(hash)).toEqual(bodies[0]);
    await writer.flush();
    expect(digest).toHaveBeenCalledTimes(1);
    expect(await reader.load(hash)).toEqual(bodies[0]);
    expect(digest).toHaveBeenCalledTimes(2);
    digest.mockRestore();
    writer.dispose();
    reader.dispose();
  });

  it('takes a drop of images larger than what it holds unwritten', async () => {
    const { doc, lib } = await open();
    const put = lib.values.put.bind(lib.values);
    // Preparing an image is quicker than writing it.
    const written = vi
      .spyOn(lib.values, 'put')
      .mockImplementation(async (...entry) => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        await put(...entry);
      });
    const files = [1, 2, 3].map((width) => {
      const bytes = new Uint8Array(30 * 1024 * 1024);
      bytes.set(pngHeader(width, 1));
      return new Blob([bytes]);
    });
    for (const file of files) await stageRasterImage(doc, file);
    await doc.flushPersistence();
    await vi.waitFor(() => expect(written).toHaveBeenCalledTimes(3));
  });

  it('refuses the next large image while earlier ones cannot be written', async () => {
    const { doc, lib, images } = await open();
    const put = vi
      .spyOn(lib.values, 'put')
      .mockRejectedValue(new Error('disk full'));
    const held = new Uint8Array(40 * 1024 * 1024);
    const key = computeImageHash(held);
    doc.addImage(key, held);
    await expect(
      doc.addImageWhenRoom(computeImageHash(bodies[0]!), held.slice(1)),
    ).rejects.toThrow('disk full');
    put.mockRestore();
    await images.flush();
    expect(images.pending()).toBe(false);
  });

  it('bounds cached durable bodies and can lazily reload an evicted body', async () => {
    const lib = localLibraryFixture();
    const images = createLocalImageStore(lib.values, 'same-id');
    const entries = Array.from({ length: 65 }, (_, index) => {
      const bytes = new Uint8Array([index]);
      return { key: computeImageHash(bytes), bytes };
    });
    // The oldest body is the first one written. Bodies put together are written
    // together, and their checksums finish in any order.
    for (const { key, bytes } of entries) {
      images.put(key, bytes);
      await images.flush();
    }
    const read = vi.spyOn(lib.values, 'get');
    expect(images.peek(entries[0]!.key)).toBeNull();
    expect(images.peek(entries.at(-1)!.key)).toEqual(entries.at(-1)!.bytes);
    expect(await images.load(entries[0]!.key)).toEqual(entries[0]!.bytes);
    expect(read).toHaveBeenCalledOnce();
    images.dispose();
    expect(images.peek(entries.at(-1)!.key)).toBeNull();
  });

  it('keeps identical document ids isolated across libraries and never falls through to the hosted provider', async () => {
    const cloudLoad = vi.fn(async () => bodies[1]!);
    const cloudPut = vi.fn();
    installWorkspaceImageStoreProvider(() => ({
      peek: () => null,
      put: cloudPut,
      load: cloudLoad,
    }));
    const first = await open(),
      second = await open();
    const hash = computeImageHash(bodies[0]!);
    first.doc.addImage(hash, bodies[0]!);
    await first.images.flush();
    expect(await first.doc.loadImage(hash)).toEqual(bodies[0]);
    expect(await second.doc.loadImage(hash)).toBeNull();
    expect(cloudLoad).not.toHaveBeenCalled();
    expect(cloudPut).not.toHaveBeenCalled();
    const hosted = await WorkspaceDoc.createEphemeral({
      workspaceId: 'same-id',
    });
    expect(await hosted.loadImage(hash)).toEqual(bodies[1]);
    await hosted.destroy();
    expect(cloudLoad).toHaveBeenCalledOnce();
  });

  it('makes bytes durable before acknowledging references and reopens text, font and image offline without eager image IO', async () => {
    const first = await open();
    const original = first.lib.values.put.bind(first.lib.values);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(first.lib.values, 'put').mockImplementation(async (key, value) => {
      await gate;
      await original(key, value);
    });
    const hash = computeImageHash(bodies[0]!);
    const image = createNode('image', { image: { src: hash, fit: 'cover' } });
    const text = createNode('text');
    const baseline = vi.mocked(first.lib.journal.append).mock.calls.length;
    let acknowledged = false;
    const action = first.doc
      .atomic('Paste', () => {
        first.doc.addImage(hash, bodies[0]!);
        first.doc.addFont({
          id: 'face',
          family: 'Offline',
          weight: 400,
          italic: false,
          bytes: bodies[1]!,
        });
        const graph = first.doc.getPages()[0]!.sceneGraph;
        graph.addNode(image);
        graph.addNode(text);
        graph.editTextBody(text.id, (body) => body.setPlainText('Saved text'));
      })
      .then(() => {
        acknowledged = true;
      });
    await vi.waitFor(() => expect(first.lib.values.put).toHaveBeenCalled());
    expect(acknowledged).toBe(false);
    expect(vi.mocked(first.lib.journal.append).mock.calls.length).toBe(
      baseline,
    );
    release();
    await action;
    expect(first.images.pending()).toBe(false);
    await first.doc.destroy();
    first.images.dispose();
    cleanup.splice(0);
    const reads = vi.spyOn(first.lib.values, 'get');
    const reopened = await open(first.lib);
    expect(reads).not.toHaveBeenCalled();
    expect(reopened.doc.getImage(hash)).toBeNull();
    expect(await reopened.doc.loadImage(hash)).toEqual(bodies[0]);
    expect(reopened.doc.getFont('face')?.bytes).toEqual(bodies[1]);
    expect(
      readPlainText(
        reopened.doc.getPages()[0]!.sceneGraph.textBodyFragment(text.id)!,
      ),
    ).toBe('Saved text');
  });

  it('refuses acknowledgement on a failed image put, retains bytes for retry and restores the action state', async () => {
    const { doc, lib, images } = await open();
    const put = vi
      .spyOn(lib.values, 'put')
      .mockRejectedValue(new Error('disk full'));
    const hash = computeImageHash(bodies[0]!);
    const image = createNode('image', { image: { src: hash, fit: 'cover' } });
    await expect(
      doc.atomic('Image', () => {
        doc.addImage(hash, bodies[0]!);
        doc.getPages()[0]!.sceneGraph.addNode(image);
      }),
    ).rejects.toMatchObject({ rolledBack: true });
    expect(doc.getPages()[0]!.sceneGraph.getNode(image.id)).toBeUndefined();
    expect(images.peek(hash)).toEqual(bodies[0]);
    expect(images.pending()).toBe(true);
    put.mockRestore();
    await images.flush();
    await doc.flushPersistence();
    expect(images.pending()).toBe(false);
    await doc.atomic('Retry image', () =>
      doc.getPages()[0]!.sceneGraph.addNode(image),
    );
    expect(doc.getPages()[0]!.sceneGraph.getNode(image.id)).toBeDefined();
  });

  it('does not publish a late read into a retired image owner', async () => {
    const lib = localLibraryFixture();
    let release!: (value: Uint8Array) => void;
    vi.spyOn(lib.values, 'get').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const images = createLocalImageStore(lib.values, 'same-id');
    const hash = computeImageHash(bodies[0]!);
    const read = images.load(hash);
    images.dispose();
    release(bodies[0]!);
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(images.peek(hash)).toBeNull();
    expect(() => images.put(hash, bodies[0]!)).toThrow();
  });
});
