import { describe, expect, it } from 'vitest';
import {
  captureDomSnapshot,
  DEFAULT_CAPTURE_LIMITS,
  extractPageLayers,
  type CaptureHost,
  type DomLayer,
  type VisualRegionRequest,
} from '../src';
import { captureCssStates } from '../src/capture-css-states';

const CROP =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

/** An image-only page with no CSS interaction states; resource fallback closures answer nothing. */
function fakeHost(options: {
  crop: string | null;
  layers?: DomLayer[];
  readLoadedAsset?: CaptureHost['readLoadedAsset'];
}): { host: CaptureHost; regions: VisualRegionRequest[] } {
  const regions: VisualRegionRequest[] = [];
  const host: CaptureHost = {
    newStateKey: () => 'state',
    evaluate: async (fn) =>
      (fn === (captureDomSnapshot as unknown)
        ? {
            layers: options.layers ?? [imageLayer],
            // An element capture: layer rects are relative to a root at this document position.
            origin: { x: 5, y: 7 },
            width: 200,
            height: 100,
            background: 'rgb(255, 255, 255)',
            truncated: false,
          }
        : fn === (captureCssStates as unknown)
          ? { layers: [], warnings: [] }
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
  const node =
    out.layerTree.root.kind === 'frame'
      ? out.layerTree.root.children[0]
      : undefined;
  if (node?.kind !== 'image') throw new Error('expected an image layer');
  return node;
};

describe('extractPageLayers image fallback', () => {
  it('overlaps a bounded window of image reads while committing assets in source order', async () => {
    let active = 0,
      peak = 0;
    const reads: string[] = [];
    const assetData = (index: number) =>
      `data:image/svg+xml;base64,${Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#00000${index}"/></svg>`,
      ).toString('base64')}`;
    const layers = Array.from({ length: 8 }, (_, index) => ({
      ...imageLayer,
      src: `https://cdn.example/image-${index}.png`,
      rect: { ...imageLayer.rect, x: index * 30 },
    }));
    const { host } = fakeHost({
      crop: null,
      layers,
      readLoadedAsset: async (url) => {
        reads.push(url);
        active++;
        peak = Math.max(peak, active);
        const index = Number(/image-(\d+)/.exec(url)![1]);
        await new Promise((resolve) =>
          setTimeout(resolve, 45 - (index % 4) * 10),
        );
        active--;
        return assetData(index);
      },
    });
    const out = await extractPageLayers(host, {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    expect(peak).toBe(4);
    expect(out.layerTree.assets.map((asset) => asset.id)).toEqual(
      layers.map((_, index) => `asset:${index}`),
    );
    expect(
      out.layerTree.root.kind === 'frame' &&
        out.layerTree.root.children.map((node) =>
          node.kind === 'image' ? node.assetId : null,
        ),
    ).toEqual(layers.map((_, index) => `asset:${index}`));
    expect(out.layerTree.assets.map((asset) => asset.dataUrl)).toEqual(
      layers.map((_, index) => assetData(index)),
    );
    expect(out.missingImages).toBe(0);
    reads.length = 0;
    peak = 0;
    await extractPageLayers(host, {
      limits: DEFAULT_CAPTURE_LIMITS,
      viewport: { x: 0, y: 0, width: 30, height: 100 },
    });
    expect(reads).toEqual([layers[0]!.src]);
    expect(peak).toBe(1);
  });

  it('abandons lookahead at the asset budget without starting page fetches after extraction ends', async () => {
    const releases: (() => void)[] = [];
    const layers = Array.from({ length: 8 }, (_, index) => ({
      ...imageLayer,
      src: `https://cdn.example/image-${index}.png`,
    }));
    let reads = 0;
    const { host } = fakeHost({
      crop: null,
      layers,
      readLoadedAsset: async () => {
        if (++reads === 1) return CROP;
        await new Promise<void>((resolve) => releases.push(resolve));
        return null;
      },
    });
    let evaluations = 0;
    const evaluate = host.evaluate;
    host.evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => {
      evaluations++;
      return evaluate(fn, arg);
    };
    const out = await extractPageLayers(host, {
      limits: {
        ...DEFAULT_CAPTURE_LIMITS,
        maxTotalAssetCharacters: CROP.length,
      },
    });
    expect(out.layerTree.assets).toHaveLength(1);
    expect(reads).toBe(4);
    const finishedEvaluations = evaluations;
    releases.forEach((release) => release());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(evaluations).toBe(finishedEvaluations);
  });

  it('keeps one image body for different URLs within the separate image budget', async () => {
    const layers = ['a', 'b', 'c'].map((name) => ({
      ...imageLayer,
      src: `https://cdn.example/${name}.png`,
    }));
    const { host } = fakeHost({
      crop: null,
      layers,
      readLoadedAsset: async (url) =>
        url.endsWith('/c.png') ? CROP.replace('AAAAE', 'AAAAD') : CROP,
    });
    const out = await extractPageLayers(host, {
      limits: {
        ...DEFAULT_CAPTURE_LIMITS,
        maxSingleResourceBytes: 1,
        maxImageAssetCharacters: CROP.length + 1,
      },
    });
    expect(out.layerTree.assets).toHaveLength(1);
    expect(out.missingImages).toBe(1);
    expect(out.warnings).toContainEqual(
      expect.objectContaining({ code: 'CAPTURE_LIMIT_EXCEEDED' }),
    );
    const root = out.layerTree.root;
    expect(
      root.kind === 'frame' &&
        root.children
          .slice(0, 2)
          .map((child) => (child.kind === 'image' ? child.assetId : null)),
    ).toEqual(['asset:0', 'asset:0']);
  });

  it('leaves an image no fetch could load without pixels, and never crops it', async () => {
    const { host, regions } = fakeHost({ crop: CROP });
    const out = await extractPageLayers(host, {
      limits: DEFAULT_CAPTURE_LIMITS,
    });
    expect(imageNode(out).assetId).toBe('missing:0');
    expect(regions).toEqual([]);
    expect(out.missingImages).toBe(1);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('host broke its contract'))],
    ['never settles', () => new Promise<never>(() => {})],
  ])(
    'keeps capturing when the host readLoadedAsset %s',
    async (_, readLoadedAsset) => {
      const { host } = fakeHost({ crop: null, readLoadedAsset });
      const out = await extractPageLayers(host, {
        limits: { ...DEFAULT_CAPTURE_LIMITS, maxEvaluateMs: 50 },
      });
      expect(imageNode(out).assetId).toBe('missing:0');
      expect(out.missingImages).toBe(1);
      expect(out.warnings.map((w) => w.code)).toEqual(['EXTRACTOR_PARTIAL']);
    },
  );
});
