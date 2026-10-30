import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CAPTURE_LIMITS, type CaptureHost } from '../src';
import {
  captureEditableScrollStates,
  planEditableScrollStates,
} from '../src/pipeline/editable-scroll-states';
import type { CaptureScrollRegion } from '../src/pipeline/scroll-regions';
import type { PageLayerExtractionV1 } from '../src/extract-page-layers';

const pageRegion: CaptureScrollRegion = {
  index: 0,
  document: true,
  name: 'Page scroll',
  documentTop: 0,
  maxLeft: 0,
  maxTop: 10000,
  strideX: 800,
  strideY: 600,
  direction: 1,
  pinnedRanges: [],
};
const base: PageLayerExtractionV1 = {
  layerTree: {
    root: {
      kind: 'frame',
      name: 'Page',
      rect: { x: 0, y: 0, width: 800, height: 10000 },
      fills: [],
      opacity: 1,
      cornerRadius: 0,
      clipsContent: true,
      children: [],
    },
    assets: [],
  },
  warnings: [],
  nodeCount: 1,
  missingImages: 0,
};
const deps = { limits: DEFAULT_CAPTURE_LIMITS };

function hostFor(regions: CaptureScrollRegion[]) {
  const evaluated: string[] = [];
  const evaluate = vi.fn(async (fn: (arg: never) => unknown) => {
    const source = fn.toString();
    evaluated.push(source);
    if (source.includes('structuralIdentity'))
      return { observations: [], discoveredCount: 0 };
    if (source.includes('findPinnedRange')) return regions;
    if (source.includes('innerWidth'))
      return { x: 0, y: 0, width: 800, height: 600 };
    return null;
  });
  const host: CaptureHost = {
    newStateKey: () => '__scroll',
    evaluate: evaluate as CaptureHost['evaluate'],
    readLoadedAsset: async () => null,
    readStyleSheets: async () => [],
    normalizeFont: async () => null,
    imageSize: async () => null,
    captureVisualRegion: async () => null,
  };
  return { host, evaluated, evaluate };
}

describe('pre-raster editable scroll planning', () => {
  it('releases an empty plan before raster work and makes no later page calls', async () => {
    const { host, evaluate, evaluated } = hostFor([pageRegion]);
    const plan = await planEditableScrollStates(host, deps);
    expect(plan.regions).toEqual([]);
    expect(
      evaluated.some((source) => source.includes('scroll-snap-type')),
    ).toBe(false);
    const calls = evaluate.mock.calls.length;
    expect(await captureEditableScrollStates(host, base, deps, plan)).toBe(
      base,
    );
    await plan.dispose();
    expect(evaluate).toHaveBeenCalledTimes(calls);
  });

  it('keeps real nested scroll states without installing policy during planning', async () => {
    const nested = {
      ...pageRegion,
      index: 1,
      document: false,
      name: 'Code',
      documentTop: 6745,
      maxLeft: 875,
      maxTop: 438,
      strideX: 510,
      strideY: 650,
    };
    const { host, evaluate, evaluated } = hostFor([pageRegion, nested]);
    const plan = await planEditableScrollStates(host, deps);
    expect(plan.regions).toEqual([nested]);
    expect(plan.nextViewport).toBeUndefined();
    expect(
      evaluated.some((source) => source.includes('scroll-snap-type')),
    ).toBe(false);
    const calls = evaluate.mock.calls.length;
    await plan.dispose();
    await plan.dispose();
    expect(evaluate).toHaveBeenCalledTimes(calls + 1);
  });
});
