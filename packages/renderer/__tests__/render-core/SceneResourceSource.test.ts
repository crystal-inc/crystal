import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as fontRegistry from '../../src/shapes/text/harfbuzzjs/fontRegistry';
import { DeltaSerializerV2 } from '../../src/render-core/DeltaSerializerV2';
import { RenderCoreCanvasEngine } from '../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../src/render-core/RenderCoreHost';
import { clearAssetRegistry, registerAsset } from '../../src/render-core/assetRegistry';
import {
  createFrozenSceneResourceSource,
  createProductSceneResourceSource,
  type SceneAssetResource,
  type SceneFontResource,
} from '../../src/render-core/SceneResourceSource';

describe('SceneResourceSource adapters', () => {
  beforeEach(() => clearAssetRegistry());

  it('the frozen adapter owns bytes, has canonical lookup, and exposes no acquisition capability', () => {
    const input = createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [{ id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes: [1, 2] }],
      images: [{ id: 'image', mimeType: 'image/png', width: 1, height: 1, bytes: [3, 4] }],
      variableSets: [], variableModes: [], variableCollections: [], activeVariableModes: [],
    });
    const source = createFrozenSceneResourceSource(input);
    expect(source.kind).toBe('frozen');
    expect('acquireAsset' in source).toBe(false);
    expect(source.getAsset('missing')).toBeUndefined();
    expect(Array.from(source.getAsset('image')!.bytes)).toEqual([3, 4]);
    expect(source.getFont({ family: 'Inter', weight: 400, italic: false })?.id).toBe('font');
    expect(source.getAsset('image')!.bytes).not.toBe(input.images[0]!.bytes);
  });

  it('returns caller-owned frozen objects, arrays, and bytes on every read', () => {
    const source = createFrozenSceneResourceSource(createNativeSceneResourceBundle({
      schemaVersion: 1,
      fonts: [{ id: 'font', family: 'Inter', weight: 400, style: 'normal', bytes: [1, 2] }],
      images: [{ id: 'image', mimeType: 'image/png', width: 1, height: 1, bytes: [3, 4] }],
      variableSets: [], variableModes: [], variableCollections: [], activeVariableModes: [],
    }));

    const asset = source.getAsset('image')!;
    asset.bytes[0] = 99;
    (asset as { id: string }).id = 'changed';
    const listedAssets = source.listAssets() as SceneAssetResource[];
    listedAssets[0]!.bytes[1] = 88;
    listedAssets.splice(0);

    const font = source.getFont({ family: 'Inter', weight: 400, italic: false })!;
    font.bytes[0] = 77;
    (font as { family: string }).family = 'Changed';
    const listedFonts = source.listFonts() as SceneFontResource[];
    listedFonts[0]!.bytes[1] = 66;
    listedFonts.splice(0);

    expect(source.getAsset('image')).toMatchObject({ id: 'image', bytes: new Uint8Array([3, 4]) });
    expect(source.listAssets()).toHaveLength(1);
    expect(source.getFont({ family: 'Inter', weight: 400, italic: false })).toMatchObject({
      family: 'Inter', bytes: new Uint8Array([1, 2]),
    });
    expect(source.listFonts()).toHaveLength(1);
  });

  it('the frozen serializer path never fetches when an image is missing', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const graph = createStandaloneSceneGraph();
    graph.addNode(createNode('image', { image: { src: 'https://example.test/missing.png', fit: 'cover' } }), null);
    const source = createFrozenSceneResourceSource(createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
      variableCollections: [], activeVariableModes: [],
    }));
    new DeltaSerializerV2(graph, new LocalScene(graph), source).serializeBulk();
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('the product adapter reflects registry updates and retains current acquisition behavior', async () => {
    const source = createProductSceneResourceSource();
    const seen: string[] = [];
    const off = source.subscribeAssets((asset) => seen.push(asset.id));
    registerAsset('registered', new Uint8Array([7]));
    expect(source.getAsset('registered')?.bytes).toEqual(new Uint8Array([7]));
    expect(seen).toEqual(['registered']);
    off();

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([8, 9]).buffer,
    });
    vi.stubGlobal('fetch', fetchSpy);
    expect(source.kind).toBe('product');
    await source.acquireAsset('https://example.test/product.png');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(Array.from(source.getAsset('https://example.test/product.png')!.bytes)).toEqual([8, 9]);
    vi.unstubAllGlobals();
  });

  it('copies product registry bytes for get, list, and subscription payloads', () => {
    const fontBytes = new Uint8Array([1, 2]);
    vi.spyOn(fontRegistry, 'getAllRegistered').mockReturnValue([{
      family: 'Inter', weight: 400, italic: false, hash: 'hash',
      buffer: fontBytes.buffer,
    } as fontRegistry.RegisteredFont]);
    const source = createProductSceneResourceSource();
    const registryAssetBytes = new Uint8Array([3, 4]);
    let subscribedAsset: SceneAssetResource | undefined;
    const off = source.subscribeAssets((asset) => { subscribedAsset = asset; });
    registerAsset('image', registryAssetBytes);
    off();

    source.getFont({ family: 'Inter', weight: 400, italic: false })!.bytes[0] = 91;
    source.listFonts()[0]!.bytes[1] = 92;
    source.getAsset('image')!.bytes[0] = 93;
    source.listAssets()[0]!.bytes[1] = 94;
    subscribedAsset!.bytes[0] = 95;
    (source.listFonts() as SceneFontResource[]).splice(0);
    (source.listAssets() as SceneAssetResource[]).splice(0);

    expect(fontBytes).toEqual(new Uint8Array([1, 2]));
    expect(source.getFont({ family: 'Inter', weight: 400, italic: false })!.bytes)
      .toEqual(new Uint8Array([1, 2]));
    expect(registryAssetBytes).toEqual(new Uint8Array([3, 4]));
    expect(source.getAsset('image')!.bytes).toEqual(new Uint8Array([3, 4]));
    expect(source.listFonts()).toHaveLength(1);
    expect(source.listAssets()).toHaveLength(1);
  });

  it('keeps delimiter-containing product font identities distinct', () => {
    vi.spyOn(fontRegistry, 'getAllRegistered').mockReturnValue([
      {
        family: 'x', weight: 400, italic: false, hash: 'hash-a',
        subsetTag: 'a|400|normal|b', buffer: new Uint8Array([1]).buffer,
      } as fontRegistry.RegisteredFont,
      {
        family: 'x|400|normal|a', weight: 400, italic: false, hash: 'hash-b',
        subsetTag: 'b', buffer: new Uint8Array([2]).buffer,
      } as fontRegistry.RegisteredFont,
    ]);

    const ids = createProductSceneResourceSource().listFonts().map(({ id }) => id);
    expect(new Set(ids)).toHaveLength(2);
  });

  it('DeltaSerializerV2 defaults to the product adapter', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, arrayBuffer: async () => new ArrayBuffer(0) });
    vi.stubGlobal('fetch', fetchSpy);
    const graph = createStandaloneSceneGraph();
    graph.addNode(createNode('image', { image: { src: 'https://example.test/default.png', fit: 'cover' } }), null);
    new DeltaSerializerV2(graph, new LocalScene(graph)).serializeBulk();
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it('RenderCoreCanvasEngine retains an injected frozen source for graph binding', () => {
    const source = createFrozenSceneResourceSource(createNativeSceneResourceBundle({
      schemaVersion: 1, fonts: [], images: [], variableSets: [], variableModes: [],
      variableCollections: [], activeVariableModes: [],
    }));
    const engine = new RenderCoreCanvasEngine(
      {} as RenderCoreHost,
      document.createElement('canvas'),
      source,
    );
    expect((engine as unknown as { resourceSource: unknown }).resourceSource).toBe(source);
  });
});
