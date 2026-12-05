import {
  ANIMATION_HEADER_SIZE,
  ANIMATION_PRIMITIVE_SIZE,
  ANIMATION_SAMPLE_SIZE,
  ANIMATION_VARIANT_OFFSET_ASSET_ID,
} from '../../../src/render-core/generated/deltaLayoutV2';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { CanvasAnimations } from '../../../src/render-core/animations/CanvasAnimations';
import { AssetRegistry } from '../../../src/render-core/channels/assetRegistry';
import { createAssetPushChannel } from '../../../src/render-core/channels/assetPushChannel';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationInstance,
} from '../../../src/render-core/animations/types';
import { clip } from './_fixture';
const catalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'test',
  sampleRateHz: 120,
  images: [
    {
      id: 'atlas',
      src: 'https://assets.example.test/atlas.png',
      width: 32,
      height: 32,
      padding: 2,
    },
  ],
  clips: [clip],
};
const instance: CanvasAnimationInstance = {
  id: 'a',
  generation: 1,
  clipId: 'fixture',
  elapsedMs: 20,
  placement: {
    kind: 'screen',
    worldAnchor: [1, 2],
    offsetCssPx: [0, 0],
    sizeCssPx: [8, 8],
    rotation: 0,
  },
  tints: [0xff00ffff],
  reducedMotion: false,
};
const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function newSerializer(sceneImage = false, assets?: AssetRegistry) {
  const graph = createStandaloneSceneGraph();
  if (sceneImage)
    graph.addNode(
      createNode('image', {
        image: { src: 'https://assets.example.test/atlas.png', fit: 'cover' },
      }),
    );
  const serializer = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    undefined,
    assets,
  );
  if (sceneImage) serializer.serializeBulk();
  return serializer;
}
function setup(delayed = false, installChannel = true) {
  let resolve!: (r: Response) => void;
  let reject!: (error: Error) => void;
  const fetcher = vi.fn(
    () =>
      new Promise<Response>((r, fail) => {
        resolve = r;
        reject = fail;
      }),
  );
  vi.stubGlobal('fetch', fetcher);
  const assets = new AssetRegistry(delayed ? null : () => new Uint8Array([1]));
  const registerAsset = vi.fn();
  const registerAnimationClip = vi.fn();
  const wake = vi.fn();
  let core = {
    registerAsset,
    registerAnimationClip,
  } as unknown as RenderCoreHost;
  let serializer = newSerializer(false, assets);
  let now = 100;
  const channel = createAssetPushChannel({
    assets,
    getCore: () => core,
    getSerializer: () => serializer,
    isDestroyed: () => false,
    markDirty: wake,
    shouldPush: (src) =>
      !animations.isAnimationSource(src) ||
      animations.needsImage(src) ||
      serializer.referencesAsset(src),
  });
  const animations = new CanvasAnimations({
    channel,
    getCore: () => core,
    getSerializer: () => serializer,
    markDirty: wake,
    now: () => now,
  });
  if (installChannel) channel.install();
  return {
    animations,
    registerAsset,
    registerAnimationClip,
    wake,
    fetcher,
    channel,
    respond: (response: Response) => resolve(response),
    rejectLoad: (error: Error) => reject(error),
    load: () =>
      resolve({
        ok: true,
        arrayBuffer: async () => new Uint8Array([1]).buffer,
      } as Response),
    advance: () => {
      now += 100;
    },
    restore: () => {
      channel.pushAll();
      animations.rebind();
    },
    page: (sceneImage = false) => {
      animations.retireLeases();
      serializer = newSerializer(sceneImage, assets);
      animations.rebind();
    },
    replaceBinding: (kind: 'core' | 'serializer') => {
      if (kind === 'core') core = { ...core };
      else serializer = newSerializer(false, assets);
    },
    bulk: () => serializer.serializeBulk(),
    sceneImage: () => {
      const graph = createStandaloneSceneGraph();
      serializer = new DeltaSerializerV2(
        graph,
        new LocalScene(graph),
        undefined,
        undefined,
        assets,
      );
      graph.addNode(
        createNode('image', {
          image: { src: 'https://assets.example.test/atlas.png', fit: 'cover' },
        }),
      );
      serializer.serializeBulk();
    },
  };
}
describe('canvas animation resource leases', () => {
  it('rejects unsupported growth and invalid following before accepting a world placement', () => {
    const { animations } = setup();
    const lease = animations.acquire(catalog);
    const world = {
      kind: 'world',
      quad: [0, 0, 10, 0, 10, 10, 0, 10],
    } as const;
    expect(() =>
      lease.set([
        {
          ...instance,
          growthNodeId: 'frame',
          placement: world,
        },
      ]),
    ).toThrow('Renderer does not support frame growth');
    expect(animations.snapshot()).toEqual([]);
    expect(() =>
      lease.set([{ ...instance, followNodeId: '', placement: world }]),
    ).toThrow('Animation follow requires');
    expect(() =>
      lease.set([
        { ...instance, followNodeId: 'frame', placement: instance.placement },
      ]),
    ).toThrow('Animation follow requires');
    expect(() =>
      lease.set([{ ...instance, followNodeId: 'frame', placement: world }]),
    ).not.toThrow();
    lease.dispose();
  });

  it('reports distinct missing, invalid data and rejected fetch sources without publishing a clip', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(true);
    const attempt = (src: string, fingerprint: string) => {
      const lease = s.animations.acquire({
        ...catalog,
        sourceFingerprint: fingerprint,
        images: [{ ...catalog.images[0]!, src }],
      });
      lease.set([instance]);
      return lease;
    };
    const expectUnavailable = (src: string, fingerprint: string) => {
      expect(warning).toHaveBeenCalledWith(
        'Canvas animation registration failed',
        { clipId: 'fixture', sourceFingerprint: fingerprint },
        expect.objectContaining({ message: expect.stringContaining(src) }),
      );
      expect(s.registerAsset).not.toHaveBeenCalled();
      expect(s.registerAnimationClip).not.toHaveBeenCalled();
      expect(s.animations.snapshot()).toEqual([]);
    };

    const missingSrc = catalog.images[0]!.src;
    const missing = attempt(missingSrc, 'test');
    s.respond({ ok: false, status: 404 } as Response);
    await flush();
    for (let i = 0; i < 3; i++) missing.set([instance]);
    await flush();
    expect(warning).toHaveBeenCalledTimes(1);
    expect(s.fetcher).toHaveBeenCalledTimes(1);
    expectUnavailable(missingSrc, 'test');
    missing.dispose();

    warning.mockClear();
    const invalidSrc = 'data:image/png;base64,%%%';
    const invalid = attempt(invalidSrc, 'invalid-data');
    await flush();
    expect(warning).toHaveBeenCalledTimes(1);
    expect(s.fetcher).toHaveBeenCalledTimes(1);
    expectUnavailable(invalidSrc, 'invalid-data');
    invalid.dispose();

    warning.mockClear();
    const rejectedSrc = 'https://assets.example.test/rejected.png';
    const rejected = attempt(rejectedSrc, 'rejected-fetch');
    const error = new Error('network unavailable');
    s.rejectLoad(error);
    await flush();
    expect(warning).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledWith(
      'AssetRegistry failed to load asset bytes',
      rejectedSrc,
      error,
    );
    expect(s.fetcher).toHaveBeenCalledTimes(2);
    expectUnavailable(rejectedSrc, 'rejected-fetch');
    rejected.dispose();
  });

  it('reports a rejected host resource push with the failing image identity', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup(true, false);
    const error = new Error('resource upload rejected');
    s.registerAsset.mockImplementation(() => {
      throw error;
    });
    const lease = s.animations.acquire(catalog);
    lease.set([instance]);
    s.load();
    await flush();
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith(
      'Canvas animation registration failed',
      { clipId: 'fixture', sourceFingerprint: 'test' },
      expect.objectContaining({
        message: expect.stringContaining('atlas.png'),
        cause: error,
      }),
    );
    expect(s.registerAnimationClip).not.toHaveBeenCalled();
    expect(s.animations.snapshot()).toEqual([]);
  });
  it.each(['dispose', 'retire', 'core', 'serializer'] as const)(
    'suppresses a rejected resource push after %s cancels preparation',
    async (cancellation) => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const s = setup(true, false);
      s.registerAsset.mockImplementation(() => {
        if (cancellation === 'dispose') s.animations.dispose();
        else if (cancellation === 'retire') lease.dispose();
        else s.replaceBinding(cancellation);
        throw new Error('obsolete resource upload');
      });
      const lease = s.animations.acquire(catalog);
      lease.set([instance]);
      s.wake.mockClear();
      s.load();
      await flush();
      expect(s.registerAsset).toHaveBeenCalledTimes(1);
      expect(warning).not.toHaveBeenCalled();
      expect(s.registerAnimationClip).not.toHaveBeenCalled();
      expect(s.animations.snapshot()).toEqual([]);
      expect(s.wake).not.toHaveBeenCalled();
    },
  );
  it.each(['dispose', 'retire', 'core', 'serializer'] as const)(
    'suppresses a delayed HTTP failure after %s cancels preparation',
    async (cancellation) => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const s = setup(true);
      const lease = s.animations.acquire(catalog);
      lease.set([instance]);
      if (cancellation === 'dispose') s.animations.dispose();
      else if (cancellation === 'retire') lease.dispose();
      else s.replaceBinding(cancellation);
      s.wake.mockClear();
      s.respond({ ok: false, status: 404 } as Response);
      await flush();
      expect(warning).not.toHaveBeenCalled();
      expect(s.registerAsset).not.toHaveBeenCalled();
      expect(s.registerAnimationClip).not.toHaveBeenCalled();
      expect(s.animations.snapshot()).toEqual([]);
      expect(s.wake).not.toHaveBeenCalled();
    },
  );
  it('exposes a vector clip while an unrelated catalog image is still loading', async () => {
    const s = setup(true);
    const vector = {
      ...clip,
      id: 'vector',
      primitives: [
        {
          kind: 'stroke' as const,
          bounds: [0, 0, 8, 8] as const,
          tintSlot: 0,
          samples: clip.primitives[0]!.samples,
          points: [
            [0, 0],
            [8, 8],
          ] as const,
          closed: false,
          widthCssPx: 1,
        },
      ],
    };
    const lease = s.animations.acquire({ ...catalog, clips: [clip, vector] });
    lease.set([
      instance,
      { ...instance, id: 'vector-instance', clipId: 'vector' },
    ]);
    await flush();
    expect(s.animations.snapshot().map((value) => value.id)).toEqual([
      'vector-instance',
    ]);
    expect(s.registerAnimationClip).toHaveBeenCalledTimes(1);
    s.load();
    await flush();
    expect(s.animations.snapshot()).toHaveLength(2);
  });
  it('announces skipped cached animation bytes when a new page first references them as scene content', async () => {
    const s = setup(true);
    const a = s.animations.acquire(catalog);
    a.set([instance]);
    a.dispose();
    s.load();
    await flush();
    expect(s.registerAsset).not.toHaveBeenCalled();
    s.page();
    s.sceneImage();
    await flush();
    expect(s.registerAsset).toHaveBeenCalledTimes(1);
    expect(s.animations.snapshot()).toEqual([]);
  });
  it('retains normal scene demand when a retired animation source becomes a scene image', async () => {
    const s = setup(true);
    const a = s.animations.acquire(catalog);
    a.set([instance]);
    a.dispose();
    s.page(true);
    s.load();
    await flush();
    expect(s.registerAsset).toHaveBeenCalledTimes(1);
    expect(s.registerAnimationClip).not.toHaveBeenCalled();
    expect(s.animations.snapshot()).toEqual([]);
  });
  it('preserves image IDs through bulk and a page switch, then restores definitions and elapsed time', async () => {
    const s = setup();
    const first = s.animations.acquire(catalog);
    first.set([instance]);
    await flush();
    s.bulk();
    expect(s.registerAsset).toHaveBeenCalledTimes(1);

    s.page();
    first.set([instance]);
    expect(s.animations.snapshot()).toEqual([]);
    const second = s.animations.acquire(catalog);
    second.set([instance]);
    await flush();
    const visible = s.animations.snapshot();
    expect(visible).toHaveLength(1);
    expect(s.registerAsset).toHaveBeenCalledTimes(1);
    expect(s.registerAnimationClip).toHaveBeenCalledTimes(2);

    s.advance();
    expect(s.animations.snapshot()).toBe(visible);
    s.restore();
    await flush();
    expect(s.animations.snapshot()[0]?.elapsedMs).toBe(120);
    expect(s.registerAsset).toHaveBeenCalledTimes(2);
    expect(s.registerAnimationClip).toHaveBeenCalledTimes(3);
    const imageIds = s.registerAnimationClip.mock.calls.map((call) => {
      const bytes = call[1] as Uint8Array;
      return new DataView(bytes.buffer).getUint32(
        ANIMATION_HEADER_SIZE +
          ANIMATION_PRIMITIVE_SIZE +
          ANIMATION_SAMPLE_SIZE +
          ANIMATION_VARIANT_OFFSET_ASSET_ID,
        true,
      );
    });
    expect(imageIds).toEqual([1, 1, 1]);
  });

  it('shares pending registration across independent leases and restarts only a changed generation', async () => {
    const s = setup();
    const a = s.animations.acquire(catalog);
    const b = s.animations.acquire(catalog);
    a.set([instance]);
    b.set([{ ...instance, elapsedMs: 40 }]);
    await flush();
    expect(s.registerAsset).toHaveBeenCalledTimes(1);
    expect(s.registerAnimationClip).toHaveBeenCalledTimes(1);
    const initial = s.animations.snapshot();
    expect(initial).toHaveLength(2);
    expect(new Set(initial.map((i) => i.instanceId)).size).toBe(2);
    const aId = initial.find((i) => i.elapsedMs === 20)!.instanceId;
    const elapsedA = () =>
      s.animations.snapshot().find((i) => i.instanceId === aId)?.elapsedMs;

    s.advance();
    a.set([{ ...instance, elapsedMs: 999 }]);
    expect(elapsedA()).toBe(120);
    a.set([{ ...instance, generation: 2, elapsedMs: 7 }]);
    expect(elapsedA()).toBe(7);
    a.dispose();
    expect(s.animations.snapshot()).toHaveLength(1);
    b.dispose();
    expect(s.animations.snapshot()).toEqual([]);

    const currentLease = s.animations.acquire(catalog);
    currentLease.set([instance]);
    expect(s.animations.snapshot()).toHaveLength(1);
    s.animations.dispose();
    currentLease.set([instance]);
    expect(s.animations.snapshot()).toEqual([]);
  });
  it('cannot revive or push an obsolete view after delayed loading', async () => {
    const s = setup(true);
    const a = s.animations.acquire(catalog);
    a.set([instance]);
    a.dispose();
    s.page();
    s.wake.mockClear();
    s.load();
    await flush();
    a.set([instance]);
    expect(s.animations.snapshot()).toEqual([]);
    expect(s.registerAsset).not.toHaveBeenCalled();
    expect(s.registerAnimationClip).not.toHaveBeenCalled();
    expect(s.wake).not.toHaveBeenCalled();
  });
});

it('tracks scene demand through replacement, removal, bulk, and resource-only lookup', async () => {
  const { DeltaWireRegistry } =
    await import('../../../src/render-core/delta/deltaWireRegistry');
  const registry = new DeltaWireRegistry();
  registry.assetIdFor('resource-only');
  expect(registry.referencesAsset('resource-only')).toBe(false);
  registry.recordNodeResources('a', () => registry.assetIdFor('shared'));
  registry.recordNodeResources('b', () => registry.assetIdFor('shared'));
  registry.retireSubtree('a');
  expect(registry.referencesAsset('shared')).toBe(true);
  registry.recordNodeResources('b', () => registry.assetIdFor('replacement'));
  expect(registry.referencesAsset('shared')).toBe(false);
  expect(registry.referencesAsset('replacement')).toBe(true);
  registry.resetIdSpace();
  expect(registry.referencesAsset('replacement')).toBe(false);
  registry.recordNodeResources('c', () => registry.assetIdFor('last'));
  registry.dispose();
  expect(registry.referencesAsset('last')).toBe(false);
});

it('notifies only completed graph binding changes and releases invalidation listeners', () => {
  const f = setup();
  const changed = vi.fn();
  const off = f.animations.subscribeInvalidation(changed);
  f.animations.rebind();
  expect(changed).not.toHaveBeenCalled();
  f.animations.publishBindingInvalidation();
  expect(changed).toHaveBeenCalledTimes(1);
  off();
  f.animations.publishBindingInvalidation();
  expect(changed).toHaveBeenCalledTimes(1);
  f.animations.subscribeInvalidation(changed);
  f.animations.dispose();
  f.animations.publishBindingInvalidation();
  expect(changed).toHaveBeenCalledTimes(1);
});
