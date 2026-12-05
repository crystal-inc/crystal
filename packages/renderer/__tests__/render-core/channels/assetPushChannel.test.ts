import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import { createAssetPushChannel } from '../../../src/render-core/channels/assetPushChannel';
import { AssetRegistry } from '../../../src/render-core/channels/assetRegistry';
import {
  decodeToRgba,
  isOffThreadDecodeAvailable,
  type DecodedRgba,
} from '../../../src/render-core/channels/decodeImageBitmap';

vi.mock('../../../src/render-core/channels/decodeImageBitmap', () => ({
  decodeToRgba: vi.fn(),
  isOffThreadDecodeAvailable: vi.fn(),
}));

const cleanups: Array<() => void> = [];
const pixels: DecodedRgba = {
  rgba: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
};
// Finish the current promise chain without relying on elapsed-time thresholds.
const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function unexpectedHostCall(): never {
  throw new Error(
    'Asset push channel called an unrelated render host operation',
  );
}

function setup() {
  const graph = createStandaloneSceneGraph();
  const assets = new AssetRegistry();
  const first = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    undefined,
    assets,
  );
  const second = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    undefined,
    assets,
  );
  let serializer = first;
  let destroyed = false;
  let active = 0;
  let peak = 0;
  const decodes: Array<{
    resolve(value: DecodedRgba | null): void;
    reject(error: Error): void;
  }> = [];
  vi.mocked(decodeToRgba).mockImplementation(() => {
    active += 1;
    peak = Math.max(peak, active);
    return new Promise<DecodedRgba | null>((resolve, reject) => {
      decodes.push({
        resolve: (value) => {
          active -= 1;
          resolve(value);
        },
        reject: (error) => {
          active -= 1;
          reject(error);
        },
      });
    });
  });
  const registerRgba = vi.fn();
  const registerEncoded = vi.fn();
  const core: RenderCoreHost = {
    applyDeltas: unexpectedHostCall,
    setViewport: unexpectedHostCall,
    render: unexpectedHostCall,
    setChrome: unexpectedHostCall,
    setBackground: unexpectedHostCall,
    setModifier: unexpectedHostCall,
    setModifierBox: unexpectedHostCall,
    setModifierCorner: unexpectedHostCall,
    cleanModifiers: unexpectedHostCall,
    registerFont: unexpectedHostCall,
    registerAssetRgba: registerRgba,
    registerAnimationClip: () => {},
    registerAsset: registerEncoded,
    textLayoutMetrics: unexpectedHostCall,
    textLayoutSnapshot: unexpectedHostCall,
    layoutSnapshot: unexpectedHostCall,
    samplePixel: unexpectedHostCall,
    isContextLost: unexpectedHostCall,
    teardown: unexpectedHostCall,
  };
  const channel = createAssetPushChannel({
    assets,
    getCore: () => core,
    getSerializer: () => serializer,
    isDestroyed: () => destroyed,
    markDirty: vi.fn(),
  });
  let uninstall = channel.install();
  cleanups.push(() => {
    uninstall();
    channel.dispose();
    first.dispose();
    second.dispose();
    assets.dispose();
    graph.destroy();
  });
  let nextAsset = 0;
  const add = (count: number) => {
    for (let i = 0; i < count; i += 1) {
      const id = nextAsset++;
      assets.register(`asset:${id}`, new Uint8Array([id]));
    }
  };
  const drain = async () => {
    while (decodes.length > 0) {
      decodes.splice(0).forEach((decode) => decode.resolve(pixels));
      await nextTurn();
    }
  };
  return {
    channel,
    decodes,
    add,
    drain,
    registerRgba,
    registerEncoded,
    peak: () => peak,
    switchPage: () => {
      serializer = second;
      channel.pushAll();
    },
    /** What a page switch does: a new serializer, the channel reinstalled. */
    rebind: () => {
      serializer = serializer === first ? second : first;
      uninstall();
      uninstall = channel.install();
    },
    first,
    second,
    destroy: () => {
      destroyed = true;
      uninstall();
      channel.releaseWaiters();
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isOffThreadDecodeAvailable).mockReturnValue(true);
});
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

describe('asset identity across page switches', () => {
  it('retains in-flight and resident assets across page switches and re-pushes on restore', async () => {
    const run = setup();
    run.add(1);
    const assetId = run.first.resolveAssetId('asset:0');
    run.rebind();
    expect(run.decodes).toHaveLength(1);
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerRgba).toHaveBeenCalledTimes(1);
    expect(run.registerRgba.mock.calls[0]![0]).toBe(assetId);
    expect(run.second.resolveAssetId('asset:0')).toBe(assetId);
    expect(decodeToRgba).toHaveBeenCalledTimes(1);

    run.add(2);
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerRgba).toHaveBeenCalledTimes(3);
    const ids = [0, 1, 2].map((i) => run.second.resolveAssetId(`asset:${i}`));

    run.rebind();
    expect(run.decodes).toHaveLength(0);
    await run.channel.awaitPending();
    // Same wire ids on the new page, so the core's bitmaps still answer them.
    expect(
      [0, 1, 2].map((i) => run.first.resolveAssetId(`asset:${i}`)),
    ).toEqual(ids);
    expect(run.decodes).toHaveLength(0);
    expect(run.registerRgba).toHaveBeenCalledTimes(3);

    // A context restore still re-pushes everything on the same serializer.
    run.channel.pushAll();
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerRgba).toHaveBeenCalledTimes(6);
    expect(run.registerRgba.mock.calls.slice(3).map(([id]) => id).sort()).toEqual(
      [...ids].sort(),
    );
  });
});

describe('asset push decode permit lifecycle', () => {
  it('rejects an in-flight decode from a previous context with the same serializer', async () => {
    const run = setup();
    run.add(1);
    const previous = run.decodes.shift()!;
    run.channel.pushAll();
    previous.resolve(pixels);
    await nextTurn();
    expect(run.registerRgba).not.toHaveBeenCalled();
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerRgba).toHaveBeenCalledTimes(1);
  });

  it('skips queued old-page assets and drains the new page after rebinding', async () => {
    const run = setup();
    run.add(9);
    expect(run.decodes).toHaveLength(3);
    run.switchPage();
    run.decodes.splice(0).forEach((decode) => decode.resolve(pixels));
    await nextTurn();
    expect(run.decodes).toHaveLength(3);
    expect(run.registerRgba).not.toHaveBeenCalled();
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerRgba).toHaveBeenCalledTimes(9);
    expect(run.peak()).toBe(3);
  });

  it('does not let newly enqueued assets steal a permit granted to a waiting asset', async () => {
    const run = setup();
    run.add(4);
    run.decodes.shift()!.resolve(pixels);
    // Admit arrivals on each microtask around release and waiter resumption.
    for (let i = 0; i < 20; i += 1) {
      await Promise.resolve();
      run.add(1);
    }
    expect(run.peak()).toBe(3);
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerRgba).toHaveBeenCalledTimes(24);
    expect(
      vi.mocked(decodeToRgba).mock.calls.map(([bytes]) => bytes[0]),
    ).toEqual(Array.from({ length: 24 }, (_, index) => index));
  });

  it('releases permits on decode failure and keeps the encoded fallback working', async () => {
    const run = setup();
    run.add(7);
    const rejected = run.channel.awaitPending();
    const assertion = expect(rejected).rejects.toThrow('decode failed');
    run.decodes.shift()!.reject(new Error('decode failed'));
    run.decodes.shift()!.resolve(null);
    await assertion;
    await run.drain();
    await run.channel.awaitPending();
    expect(run.registerEncoded).toHaveBeenCalledTimes(1);
    expect(run.registerRgba).toHaveBeenCalledTimes(5);
    expect(run.peak()).toBe(3);
  });

  it('cancels queued acquirers on teardown while active permits settle normally', async () => {
    const run = setup();
    run.add(9);
    const pending = run.channel.awaitPending();
    run.destroy();
    run.channel.releaseWaiters(); // cancellation is idempotent
    await nextTurn();
    expect(decodeToRgba).toHaveBeenCalledTimes(3);
    await run.drain();
    await pending;
    expect(run.registerRgba).not.toHaveBeenCalled();
    expect(run.registerEncoded).not.toHaveBeenCalled();
    expect(run.peak()).toBe(3);
  });
});
