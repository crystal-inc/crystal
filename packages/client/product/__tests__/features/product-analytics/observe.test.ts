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

it('reports a sent turn once when it starts and once when it ends, with its failure code', async () => {
  const observe = await load();
  observe.observeAgentTurnSent('t1', 'device', 'claude-opus');
  observe.observeAgentTurnEnded('t1', 'turn.started');
  observe.observeAgentTurnEnded('t1', 'turn.failed', 'model-rate-limited');
  observe.observeAgentTurnEnded('t1', 'turn.failed', 'model-rate-limited');
  expect(tracked).toEqual([
    {
      type: 'agent.turn',
      status: 'started',
      engine: 'device',
      model: 'claude-opus',
    },
    expect.objectContaining({
      type: 'agent.turn',
      status: 'failed',
      engine: 'device',
      model: 'claude-opus',
      failure: 'model-rate-limited',
      durationMs: expect.any(Number),
      toolCalls: 0,
      toolFailures: 0,
    }),
  ]);
});

it('counts nothing for turns this session did not send, such as a replayed history', async () => {
  const observe = await load();
  observe.observeAgentTurnEnded('old', 'turn.completed');
  expect(tracked).toEqual([]);
});

it('drops a model id that is not a catalog slug', async () => {
  const observe = await load();
  observe.observeAgentTurnSent('t2', 'crystal', 'free text with spaces');
  expect(tracked).toEqual([
    { type: 'agent.turn', status: 'started', engine: 'crystal' },
  ]);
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
  failNext.value = true;
  expect(() =>
    observe.observeAgentTurnSent('t3', 'crystal', undefined),
  ).not.toThrow();
});

it('counts a turn’s tool calls once each, and reports a failed tool by name and code', async () => {
  const observe = await load();
  observe.observeAgentTurnSent('t4', 'crystal', undefined);
  observe.observeAgentToolEnded('t4', 'c1', 'tool.completed', 'read');
  observe.observeAgentToolEnded('t4', 'c1', 'tool.completed', 'read');
  observe.observeAgentToolEnded(
    't4',
    'c2',
    'tool.failed',
    'edit',
    'invalid-attrs',
  );
  observe.observeAgentToolEnded(
    't4',
    'c2',
    'tool.failed',
    'edit',
    'invalid-attrs',
  );
  observe.observeAgentToolEnded(
    'other',
    'c3',
    'tool.failed',
    'edit',
    'invalid-attrs',
  );
  observe.observeAgentTurnEnded('t4', 'turn.completed');
  expect(tracked.slice(1)).toEqual([
    {
      type: 'agent.tool',
      status: 'failed',
      engine: 'crystal',
      tool: 'edit',
      code: 'invalid-attrs',
    },
    expect.objectContaining({
      type: 'agent.turn',
      status: 'succeeded',
      toolCalls: 2,
      toolFailures: 1,
    }),
  ]);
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
