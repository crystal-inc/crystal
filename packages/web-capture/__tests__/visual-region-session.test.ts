import { describe, expect, it, vi } from 'vitest';
import {
  captureDomSnapshot,
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type CaptureHost,
  type DomLayer,
} from '../src';

const rasterLayer: DomLayer = {
  parent: -1,
  kind: 'frame',
  name: 'Raster',
  rect: { x: 0, y: 0, width: 20, height: 20 },
  opacity: 1,
  clipsContent: false,
  background: 'none',
  backgroundSize: 'auto',
  backgroundColor: 'transparent',
  boxShadow: 'none',
  filter: 'none',
  backdropFilter: 'none',
  radius: [0, 0, 0, 0],
  borders: [],
  blendMode: 'normal',
  zIndex: 0,
  positioned: false,
  rasterReason: 'Canvas',
};

function sessionHost() {
  const capture = vi.fn(async () => 'data:image/png;base64,AA==');
  const dispose = vi.fn(async () => {});
  const standalone = vi.fn(async () => null);
  const create = vi.fn(() => ({ capture, dispose }));
  const host: CaptureHost = {
    newStateKey: () => 'regions',
    evaluate: async (fn) =>
      (fn === (captureDomSnapshot as unknown)
        ? {
            layers: Array.from({ length: 12 }, (_, index) => ({
              ...rasterLayer,
              name: `Raster ${index}`,
              rect: { ...rasterLayer.rect, x: index * 20 },
            })),
            origin: { x: 0, y: 0 },
            width: 400,
            height: 100,
            background: 'transparent',
            truncated: false,
          }
        : null) as never,
    readLoadedAsset: async () => null,
    readStyleSheets: async () => [],
    normalizeFont: async () => null,
    imageSize: async () => null,
    captureVisualRegion: standalone,
    createVisualRegionSession: create,
  };
  return { host, create, capture, dispose, standalone };
}

const deps = {
  limits: DEFAULT_CAPTURE_LIMITS,
  viewport: { x: 0, y: 0, width: 400, height: 100 },
};

describe('extraction visual region sessions', () => {
  it('captures many regions in one scoped session and disposes it once', async () => {
    const { host, create, capture, dispose, standalone } = sessionHost();
    const result = await extractPageLayers(host, deps);
    expect(result.layerTree.assets).toHaveLength(1);
    expect(result.layerTree.root).toMatchObject({
      children: Array.from({ length: 12 }, (_, index) => ({
        kind: 'image',
        rect: { x: index * 20 },
        assetId: result.layerTree.assets[0]?.id,
      })),
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(12);
    expect(standalone).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('disposes after rejected and cancelled pixel grabs while preserving the remaining regions', async () => {
    const { host, capture, dispose } = sessionHost();
    capture.mockRejectedValueOnce(new Error('snapshot failed'));
    capture.mockRejectedValueOnce(
      new DOMException('capture cancelled', 'AbortError'),
    );
    const result = await extractPageLayers(host, deps);
    expect(result.layerTree.assets).toHaveLength(1);
    expect(result.layerTree.root).toMatchObject({
      children: Array.from({ length: 12 }, (_, index) => ({
        kind: 'image',
        rect: { x: index * 20 },
        assetId:
          index < 2 ? `missing:${index}` : result.layerTree.assets[0]?.id,
      })),
    });
    expect(capture).toHaveBeenCalledTimes(12);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('hands the next viewport to disposal after releasing the snapshot', async () => {
    const { host, dispose } = sessionHost();
    const events: string[] = [];
    const evaluate = host.evaluate;
    host.evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => {
      if (fn.name === 'releaseCaptureState') events.push('release');
      if (fn.name === 'scrollCaptureViewport') events.push('next viewport');
      return evaluate(fn, arg);
    };
    dispose.mockImplementation(async () => {
      events.push('dispose');
    });
    await extractPageLayers(host, { ...deps, nextViewport: { x: 0, y: 6745 } });
    expect(events).toEqual(['release', 'dispose']);
    expect(dispose).toHaveBeenCalledWith({ nextViewport: { x: 0, y: 6745 } });
  });

  it('does not create a session when no region needs pixels', async () => {
    const { host, create, dispose } = sessionHost();
    await extractPageLayers(host, {
      ...deps,
      viewport: { x: 1000, y: 0, width: 20, height: 20 },
    });
    expect(create).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('disposes when extraction fails after photographing a region', async () => {
    const { host, capture, dispose } = sessionHost();
    await expect(
      extractPageLayers(host, {
        ...deps,
        nextViewport: { x: 0, y: 6745 },
        limits: { ...DEFAULT_CAPTURE_LIMITS, maxLayerNodes: 1 },
      }),
    ).rejects.toThrow('layer nodes');
    expect(capture).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledWith(undefined);
  });
});
