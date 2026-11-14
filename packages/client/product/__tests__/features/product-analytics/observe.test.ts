import { beforeEach, expect, it, vi } from 'vitest';

const tracked = vi.hoisted(() => [] as unknown[]);
const failNext = vi.hoisted(() => ({ value: false }));
const collecting = vi.hoisted(() => ({ value: true }));
vi.mock('@/features/product-analytics/core/productAnalytics', () => ({
  canCollectProduct: () => collecting.value,
  trackProduct: (data: unknown) => {
    if (failNext.value) {
      failNext.value = false;
      throw new Error('telemetry broke');
    }
    tracked.push(data);
  },
}));

const load = async () => {
  vi.resetModules();
  return import('@/features/product-analytics/core/observe');
};

beforeEach(() => {
  tracked.length = 0;
  failNext.value = false;
  collecting.value = true;
});

it('counts a feature once per session', async () => {
  const observe = await load();
  observe.observeFeature('tool.pen');
  observe.observeFeature('tool.pen');
  observe.observeFeature('browser');
  expect(tracked).toEqual([
    { type: 'feature.used', feature: 'tool.pen' },
    { type: 'feature.used', feature: 'browser' },
  ]);
});

it('never lets telemetry fail the caller', async () => {
  const observe = await load();
  failNext.value = true;
  expect(() => observe.observeFeature('tokens.panel')).not.toThrow();
});

const page = (loaded: boolean, nodes: number) => ({
  isSceneGraphLoaded: loaded,
  get sceneGraph() {
    if (!loaded) throw new Error('a lazy page must not be loaded');
    return {
      getAllNodes: () =>
        new Map(Array.from({ length: nodes }, (_, i) => [String(i), i])),
    };
  },
});

it('measures a document once idle, counting only pages already loaded', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', undefined);
  try {
    const observe = await load();
    observe.observeDocumentSize({
      getPages: () => [page(true, 3), page(false, 0), page(true, 5)],
    });
    expect(tracked).toEqual([]);
    vi.runAllTimers();
    expect(tracked).toEqual([
      {
        type: 'document.size',
        pages: 3,
        measuredPages: 2,
        nodes: 8,
        maxPageNodes: 5,
      },
    ]);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('does not measure without permission to collect', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestIdleCallback', undefined);
  collecting.value = false;
  try {
    const observe = await load();
    const getPages = vi.fn(() => [page(true, 3)]);
    observe.observeDocumentSize({ getPages });
    vi.runAllTimers();
    expect(getPages).not.toHaveBeenCalled();
    expect(tracked).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
