import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import { AssetRegistry } from '../../src/render-core/channels/assetRegistry';

afterEach(() => vi.unstubAllGlobals());

function serializerWithAssets(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  assets: AssetRegistry,
): DeltaSerializerV2 {
  return new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    undefined,
    assets,
  );
}

describe('presented scene required image resources', () => {
  it('keeps a failed current image unready across retries, then recovers from actual bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    const assets = new AssetRegistry();
    const graph = createStandaloneSceneGraph();
    const node = createNode('image', {
      image: { src: 'https://example.test/image.png', fit: 'fill' },
    });
    graph.addNode(node);
    const serializer = serializerWithAssets(graph, assets);
    serializer.serializeBulk();
    expect(await serializer.awaitReferencedAssets()).toBe(false);
    expect(await serializer.awaitReferencedAssets()).toBe(false);
    assets.register(node.components.image!.src, new Uint8Array([1, 2, 3]));
    expect(await serializer.awaitReferencedAssets()).toBe(true);
    serializer.dispose();
    assets.dispose();
    graph.destroy();
  });

  it('does not keep removed images or unrelated registry images as required scene content', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    const assets = new AssetRegistry();
    const graph = createStandaloneSceneGraph();
    const node = createNode('image', {
      image: { src: 'https://example.test/removed.png', fit: 'fill' },
    });
    graph.addNode(node);
    const serializer = serializerWithAssets(graph, assets);
    serializer.serializeBulk();
    expect(await serializer.awaitReferencedAssets()).toBe(false);
    graph.removeNode(node.id);
    serializer.serializeBulk();
    serializer.resolveAssetId('https://example.test/unrelated.png');
    expect(await serializer.awaitReferencedAssets()).toBe(true);
    serializer.dispose();
    assets.dispose();
    graph.destroy();
  });

  it('waits for delayed bytes referenced by the actual serialized scene', async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const assets = new AssetRegistry();
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('image', {
        image: { src: 'https://example.test/delayed.png', fit: 'fill' },
      }),
    );
    const serializer = serializerWithAssets(graph, assets);
    serializer.serializeBulk();
    let settled = false;
    const waiting = serializer.awaitReferencedAssets().then((ready) => {
      settled = true;
      return ready;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    } as Response);
    expect(await waiting).toBe(true);
    serializer.dispose();
    assets.dispose();
    graph.destroy();
  });
});
