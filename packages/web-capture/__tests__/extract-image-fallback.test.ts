import { describe, expect, it } from 'vitest';
import {
  captureDomSnapshot,
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type CaptureHost,
  type DomLayer,
  type VisualRegionRequest,
} from '../src';

const CROP = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const imageLayer: DomLayer = {
  parent: -1,
  kind: 'image',
  name: 'Hero',
  rect: { x: 10, y: 20, width: 30, height: 40 },
  opacity: 1,
  clipsContent: false,
  background: 'none',
  backgroundSize: 'auto',
  backgroundColor: 'rgba(0, 0, 0, 0)',
  boxShadow: 'none',
  filter: 'none',
  backdropFilter: 'none',
  radius: [0, 0, 0, 0],
  borders: [],
  blendMode: 'normal',
  zIndex: 0,
  positioned: false,
  src: 'https://cdn.example/hero.png',
  imageFit: 'fill',
};

/** A page whose one image no fetch can load; every other in-page closure answers nothing. */
function fakeHost(options: {
  crop: string | null;
  readLoadedAsset?: CaptureHost['readLoadedAsset'];
}): { host: CaptureHost; regions: VisualRegionRequest[] } {
  const regions: VisualRegionRequest[] = [];
  const host: CaptureHost = {
    newStateKey: () => 'state',
    evaluate: async (fn) =>
      (fn === (captureDomSnapshot as unknown)
        ? {
            layers: [imageLayer],
            // An element capture: layer rects are relative to a root at this document position.
            origin: { x: 5, y: 7 },
            width: 200,
            height: 100,
            background: 'rgb(255, 255, 255)',
            truncated: false,
          }
        : null) as never,
    readLoadedAsset: options.readLoadedAsset ?? (async () => null),
    readStyleSheets: async () => [],
    normalizeFont: async () => null,
    captureVisualRegion: async (request) => {
      regions.push(request);
      return options.crop;
    },
    imageSize: async () => null,
  };
  return { host, regions };
}

const imageNode = (out: Awaited<ReturnType<typeof extractPageLayers>>) => {
  const node = out.layerTree.root.kind === 'frame' ? out.layerTree.root.children[0] : undefined;
  if (node?.kind !== 'image') throw new Error('expected an image layer');
  return node;
};

describe('extractPageLayers image fallback', () => {
  it('crops a visible image from the viewport when its fetch fails', async () => {
    const { host, regions } = fakeHost({ crop: CROP });
    const out = await extractPageLayers(host, { limits: DEFAULT_CAPTURE_LIMITS, cropFailedImages: true });
    const node = imageNode(out);
    expect(out.layerTree.assets).toEqual([{ id: node.assetId, dataUrl: CROP }]);
    expect(regions).toHaveLength(1);
    expect(regions[0]).toMatchObject({
      backgroundOnly: false,
      layer: imageLayer,
      documentRect: { x: 15, y: 27, width: 30, height: 40 },
    });
    expect(out.missingImages).toBe(0);
    expect(out.warnings).toEqual([]);
  });

  it('counts an image that neither the fetch nor the crop could load', async () => {
    const { host, regions } = fakeHost({ crop: null });
    const out = await extractPageLayers(host, { limits: DEFAULT_CAPTURE_LIMITS, cropFailedImages: true });
    expect(imageNode(out).assetId).toBe('missing:0');
    expect(out.layerTree.assets).toEqual([]);
    expect(regions).toHaveLength(1);
    expect(out.missingImages).toBe(1);
    expect(out.warnings.map((w) => w.code)).toEqual(['EXTRACTOR_PARTIAL']);
  });

  it('never crops for a host that does not opt in', async () => {
    const { host, regions } = fakeHost({ crop: CROP });
    const out = await extractPageLayers(host, { limits: DEFAULT_CAPTURE_LIMITS });
    expect(imageNode(out).assetId).toBe('missing:0');
    expect(regions).toEqual([]);
    expect(out.missingImages).toBe(1);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('host broke its contract'))],
    ['never settles', () => new Promise<never>(() => {})],
  ])('keeps capturing when the host readLoadedAsset %s', async (_, readLoadedAsset) => {
    const { host } = fakeHost({ crop: null, readLoadedAsset });
    const out = await extractPageLayers(host, {
      limits: { ...DEFAULT_CAPTURE_LIMITS, maxEvaluateMs: 50 },
    });
    expect(imageNode(out).assetId).toBe('missing:0');
    expect(out.missingImages).toBe(1);
    expect(out.warnings.map((w) => w.code)).toEqual(['EXTRACTOR_PARTIAL']);
  });
});
