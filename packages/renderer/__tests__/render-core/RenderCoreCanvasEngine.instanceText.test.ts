/**
 * The engine side of instance occurrence text past one wire batch: the
 * serializer defers what a batch could not measure, and the graph binding must
 * wake the loop for it — an agent's one-update design has no further input to
 * wake it. Driven through the real engine frame loop over a recording host.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { RenderCoreCanvasEngine } from '../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../src/render-core/RenderCoreHost';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import { nodeSelection } from '../_sceneSelection';
import {
  BoxMirror,
  cardDesign,
  overrideProvider,
} from './delta/_instanceTextDesign';

let rafQueue: FrameRequestCallback[] = [];

beforeEach(() => {
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setActiveTextLayoutMetricsProvider(null);
});

/** Run frames until the loop goes back to sleep; the count it took. */
function runUntilIdle(): number {
  let frames = 0;
  while (rafQueue.length > 0) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
    frames += 1;
    if (frames > 100) throw new Error('never went back to sleep');
  }
  return frames;
}

function recordingHost(mirror: BoxMirror): RenderCoreHost {
  return {
    applyDeltas: (buffer) => {
      mirror.apply(buffer);
      return 0;
    },
    setViewport: () => {},
    setChrome: () => {},
    setBackground: () => {},
    resizeSurface: () => {},
    setModifier: () => {},
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    registerAsset: () => {},
    cleanModifiers: () => {},
    render: () => 0,
    isContextLost: () => false,
    layoutSnapshot: () => null,
    samplePixel: () => null,
    teardown: () => {},
  };
}

/** The state reads the engine makes; every other member is an inert stub. */
function stateOver(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
): { provider: CanvasStateProvider; fire: () => void } {
  const subscribers = new Set<() => void>();
  const components = createTestComponentIndex(graph);
  const reads: Partial<CanvasStateProvider> = {
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getSelection: () => nodeSelection(),
    getComponentIndex: () => components,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0xcccccc,
      background: 0xf5f5f5,
      selectionColor: 0x0d99ff,
      backgroundPattern: 'dots' as const,
      canvasColor: '#f5f5f5',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'page', name: 'Page' }],
    getActivePageId: () => 'page',
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getTokenStore: () => null,
    commitEphemeral: (fn: () => void) => fn(),
    subscribe: (cb: () => void) => {
      subscribers.add(cb);
      return () => {
        subscribers.delete(cb);
      };
    },
  } as Partial<CanvasStateProvider>;
  const provider = new Proxy(reads, {
    get: (target, key) =>
      key in target ? Reflect.get(target, key) : () => undefined,
  }) as CanvasStateProvider;
  return { provider, fire: () => subscribers.forEach((cb) => cb()) };
}

const presence = new Proxy(
  {
    getLocalPresence: () => null,
    getRemotePresences: () => new Map(),
    getKeyedPresences: () => new Map(),
    subscribe: () => () => {},
    subscribeKeyed: () => () => {},
  },
  {
    get: (target, key) =>
      key in target ? Reflect.get(target, key) : () => undefined,
  },
) as unknown as PresenceProvider;

describe('RenderCoreCanvasEngine — instance text past one wire batch', () => {
  it('keeps waking until every instance of a one-update design is sized', () => {
    const { graph, instanceIds, addInstances } = cardDesign(60, {
      deferInstances: true,
    });
    const mirror = new BoxMirror();
    const engine = new RenderCoreCanvasEngine(
      recordingHost(mirror),
      document.createElement('canvas'),
    );
    const state = stateOver(graph);
    engine.init(document.createElement('div'), state.provider, presence);
    runUntilIdle();

    // The metrics authority is live before the design arrives, as it is when
    // an agent's update reaches an open editor.
    overrideProvider();
    addInstances!();
    state.fire();
    runUntilIdle();

    // Every card hugs its measured override (120 × 20 plus 5 px padding); an
    // unmeasured one would still show its source box, 30 × 20.
    expect(
      mirror.all().filter(({ w, h }) => w === 130 && h === 30),
    ).toHaveLength(instanceIds.length);
    engine.destroy();
  });
});
