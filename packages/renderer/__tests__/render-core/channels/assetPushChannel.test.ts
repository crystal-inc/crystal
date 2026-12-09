import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import type { RenderCoreHost } from '../../../src/render-core/RenderCoreHost';
import { createAssetPushChannel } from '../../../src/render-core/channels/assetPushChannel';
import { AssetRegistry } from '../../../src/render-core/channels/assetRegistry';

const cleanups: Array<() => void> = [];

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
  const registerRgba = vi.fn();
  const registerEncoded = vi.fn();
  const markDirty = vi.fn();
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
    markDirty,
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
  return {
    channel,
    add,
    registerRgba,
    registerEncoded,
    markDirty,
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
    },
  };
}

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

describe('asset push channel', () => {
  it('hands the host the encoded bytes and wakes the loop, never pixels', async () => {
    const run = setup();
    run.add(2);
    await run.channel.awaitPending();
    expect(run.registerEncoded.mock.calls.map(([, bytes]) => bytes[0])).toEqual(
      [0, 1],
    );
    expect(run.registerRgba).not.toHaveBeenCalled();
    expect(run.markDirty).toHaveBeenCalledTimes(2);
    expect(run.channel.isPushed('asset:1')).toBe(true);
  });

  it('keeps wire ids across page switches and re-pushes everything on restore', async () => {
    const run = setup();
    run.add(3);
    await run.channel.awaitPending();
    const ids = [0, 1, 2].map((i) => run.first.resolveAssetId(`asset:${i}`));

    run.rebind();
    await run.channel.awaitPending();
    // Same wire ids on the new page, so the core's bitmaps still answer them.
    expect(
      [0, 1, 2].map((i) => run.second.resolveAssetId(`asset:${i}`)),
    ).toEqual(ids);
    expect(run.registerEncoded).toHaveBeenCalledTimes(3);

    // A context restore re-pushes everything under the same ids.
    run.channel.pushAll();
    await run.channel.awaitPending();
    expect(run.registerEncoded).toHaveBeenCalledTimes(6);
    expect(
      run.registerEncoded.mock.calls
        .slice(3)
        .map(([id]) => id)
        .sort(),
    ).toEqual([...ids].sort());
  });

  it('pushes nothing once its engine is torn down', async () => {
    const run = setup();
    run.destroy();
    run.add(2);
    run.channel.pushAll();
    await run.channel.awaitPending();
    expect(run.registerEncoded).not.toHaveBeenCalled();
  });
});
