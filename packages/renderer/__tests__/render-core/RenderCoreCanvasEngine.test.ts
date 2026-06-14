// packages/renderer/__tests__/render-core/RenderCoreCanvasEngine.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { RenderCoreCanvasEngine, type RenderCoreHandle } from '../../src/render-core/RenderCoreCanvasEngine';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import { ViewportManager } from '../../src/systems/ViewportManager';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import type { CanvasStateProvider } from '../../src/types';
import type { GesturePresence, PresenceProvider } from '../../src/core/PresenceProvider';

/**
 * A recording {@link RenderCoreHandle}: every wasm-bound call is logged so the
 * test can assert the per-frame drive order (apply_deltas → set_viewport →
 * set_chrome → set_background → render) without a real render-core module.
 * `applyDeltas` records whether the buffer was a BULK (header flag) so the
 * page-switch re-bulk handshake is testable.
 */
type CoreCall =
  | { kind: 'applyDeltas'; bulk: boolean; byteLength: number }
  | { kind: 'setViewport'; x: number; y: number; scale: number }
  | { kind: 'setChrome'; len: number }
  | { kind: 'setBackground'; bg: number; dot: number; pattern: number }
  | { kind: 'render'; budget: number }
  | { kind: 'setModifier' }
  | { kind: 'cleanModifiers' };

/**
 * Read the delta v2 header BULK bit. Header layout (`writeHeaderV2`): magic
 * u8[4], version u16 @4, count u32 @6, flags u16 @10 (LE). BULK = bit 0
 * (`HEADER_FLAGS.BULK`).
 */
function isBulkBuffer(buf: ArrayBuffer): boolean {
  const flags = new DataView(buf).getUint16(10, true);
  return (flags & 0x01) === 0x01;
}

/**
 * @param renderCodes optional script of `render` return codes consumed in order;
 *   once exhausted (or omitted) `render` returns 0 (Full). Lets a test stage a
 *   timesliced drain (e.g. `[1, 1, 0]` = Partial, Partial, then Full) so the
 *   `settleToFull` drive loop is exercised deterministically without a real core.
 */
function recordingCore(renderCodes?: number[]): {
  core: RenderCoreHandle;
  calls: CoreCall[];
  lost: { value: boolean };
} {
  const calls: CoreCall[] = [];
  const lost = { value: false };
  const codes = renderCodes ? [...renderCodes] : [];
  const core: RenderCoreHandle = {
    applyDeltas: (buf) =>
      calls.push({ kind: 'applyDeltas', bulk: isBulkBuffer(buf), byteLength: buf.byteLength }),
    setViewport: (x, y, scale) => calls.push({ kind: 'setViewport', x, y, scale }),
    setChrome: (bytes) => calls.push({ kind: 'setChrome', len: bytes.length }),
    setBackground: (bg, dot, pattern) => calls.push({ kind: 'setBackground', bg, dot, pattern }),
    setModifier: () => calls.push({ kind: 'setModifier' }),
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    cleanModifiers: () => calls.push({ kind: 'cleanModifiers' }),
    render: (_now, budget) => {
      calls.push({ kind: 'render', budget });
      return codes.length > 0 ? codes.shift()! : 0; // default Full
    },
    isContextLost: () => lost.value,
  };
  return { core, calls, lost };
}

/** Minimal in-memory presence provider. */
function makePresence(): PresenceProvider {
  let local: GesturePresence | null = null;
  const subs = new Set<() => void>();
  return {
    getLocalPresence: () => local,
    setLocalPresence: (next: GesturePresence | null) => {
      local = next;
      subs.forEach((c) => c());
    },
    getRemotePresences: () => new Map(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKey: () => null,
    subscribeKeyed: () => () => {},
  } as unknown as PresenceProvider;
}

/**
 * A state provider over a real `SceneGraph`. `setGraph` swaps the active graph
 * (the page-switch the scene-store shim performs in production) so the engine's
 * graph-ref change detection + re-bulk can be exercised.
 */
function makeStateProvider(initial: SceneGraph): {
  provider: CanvasStateProvider;
  setGraph: (g: SceneGraph) => void;
  fire: () => void;
} {
  let graph = initial;
  const subs = new Set<() => void>();
  let viewport = { x: 0, y: 0, scale: 1 };
  const provider = {
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getSelection: () => ({ selectedIds: new Set<string>(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => viewport,
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light' as const,
      dotColor: 0xcccccc,
      background: 0xf5f5f5,
      primaryColor: 0x4f6ef7,
      selectionColor: 0x0d99ff,
      backgroundPattern: 'dots' as const,
      canvasColor: '#f5f5f5',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'p1', name: 'Page 1' }],
    getActivePageId: () => 'p1',
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    addNode: vi.fn(), removeNode: vi.fn(), moveNode: vi.fn(),
    reorderChildren: vi.fn(), updateNode: vi.fn(), updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(), insertCollectionItem: vi.fn(), removeCollectionItem: vi.fn(),
    commit: (_l: string, fn: () => void) => Promise.resolve(fn()),
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(), deselect: vi.fn(), toggleSelect: vi.fn(),
    clearSelection: vi.fn(), setHovered: vi.fn(), setDropTargetFrame: vi.fn(),
    setViewport: (v: Partial<typeof viewport>) => {
      viewport = { ...viewport, ...v };
    },
    setActiveTool: vi.fn(), setActiveSubTool: vi.fn(), setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(), clearLock: vi.fn(), tryReleaseLock: vi.fn(), setEditingPathId: vi.fn(),
    getEditingState: () => ({ nodeId: null, cursorPos: 0, selectionStart: null, selectionEnd: null }),
    enterEditing: vi.fn(), exitEditing: vi.fn(), updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    getVariableStore: () => null,
  } as unknown as CanvasStateProvider;
  return {
    provider,
    setGraph: (g) => {
      graph = g;
    },
    fire: () => subs.forEach((c) => c()),
  };
}

/** The wasm render return codes (the boundary contract): 0 = Full, 1 = Partial. */
const RENDER_FULL = 0;
const RENDER_PARTIAL = 1;

/** Capture rAF callbacks so the test drives frames deterministically. */
let rafQueue: FrameRequestCallback[] = [];

function flushFrames(n = 1): void {
  for (let i = 0; i < n; i++) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
  }
}

beforeEach(() => {
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  // jsdom lacks ResizeObserver — a no-op stub (the engine only needs construct).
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
});

function seedGraph(): SceneGraph {
  const g = createStandaloneSceneGraph();
  g.addNode(createNode('rect', { transform: { x: 10, y: 20, width: 100, height: 50 } }), null);
  g.addNode(createNode('frame', { transform: { x: 200, y: 0, width: 300, height: 300 } }), null);
  return g;
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  // jsdom canvas methods used by pointer capture are stubbed lazily.
  c.setPointerCapture = () => {};
  c.releasePointerCapture = () => {};
  c.hasPointerCapture = () => false;
  return c;
}

describe('RenderCoreCanvasEngine', () => {
  it('registers the shared systems + interaction handlers (no rendering layer)', () => {
    const { core } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);

    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());
    engine.interactions.register(new SelectionHandler());

    engine.init(document.createElement('div'), provider, presence);

    const systemNames = engine.systems.getPlugins().map((p) => p.name);
    const handlerNames = engine.interactions.getPlugins().map((p) => p.name);
    expect(systemNames).toContain('viewportManager');
    expect(systemNames).toContain('spatialIndex');
    expect(handlerNames).toContain('selection');

    engine.destroy();
  });

  it('drives one frame: apply_deltas (bulk first) + set_viewport + set_chrome + set_background + render', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const { provider } = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new ViewportManager(engine.viewportSink));
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), provider, presence);
    flushFrames(1);

    const kinds = calls.map((c) => c.kind);
    expect(kinds).toContain('applyDeltas');
    expect(kinds).toContain('setViewport');
    expect(kinds).toContain('setChrome');
    expect(kinds).toContain('setBackground');
    expect(kinds).toContain('render');

    // The FIRST applyDeltas is a BULK seed.
    const firstApply = calls.find((c) => c.kind === 'applyDeltas');
    expect(firstApply).toMatchObject({ kind: 'applyDeltas', bulk: true });

    // Drive order: apply_deltas before render.
    const applyIdx = kinds.indexOf('applyDeltas');
    const renderIdx = kinds.indexOf('render');
    expect(applyIdx).toBeLessThan(renderIdx);

    engine.destroy();
  });

  it('emits an INCREMENTAL delta on a subsequent frame (not a per-frame re-bulk)', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1); // bulk frame
    calls.length = 0;

    // A node edit + a wake → second frame is an incremental dirty-pull.
    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
    engine.markDirty();
    flushFrames(1);

    const applies = calls.filter((c) => c.kind === 'applyDeltas');
    expect(applies.length).toBeGreaterThan(0);
    expect(applies.every((c) => c.kind === 'applyDeltas' && c.bulk === false)).toBe(true);

    engine.destroy();
  });

  it('page-switch handshake: a new graph reference triggers a BULK re-seed', () => {
    const { core, calls } = recordingCore();
    const graph1 = seedGraph();
    const sp = makeStateProvider(graph1);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1); // page-1 bulk
    calls.length = 0;

    // Swap the active graph (page switch): the scene-store shim re-points.
    const graph2 = createStandaloneSceneGraph();
    graph2.addNode(createNode('ellipse', { transform: { x: 0, y: 0, width: 80, height: 80 } }), null);
    sp.setGraph(graph2);
    engine.markDirty();
    flushFrames(1);

    const firstApply = calls.find((c) => c.kind === 'applyDeltas');
    expect(firstApply).toMatchObject({ kind: 'applyDeltas', bulk: true });

    engine.destroy();
  });

  it('ViewportManager under render-core calls set_viewport (not a Pixi container mutate)', () => {
    const { core, calls } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new ViewportManager(engine.viewportSink));

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1);
    calls.length = 0;

    // Pan/zoom the viewport + wake → ViewportManager pushes set_viewport. The
    // viewport's SCREEN-CSS pan (x: -150, y: 75) is converted to render-core's
    // WORLD-space pan by dividing by the scale (÷2 → -75, 37.5), so the on-screen
    // device translation (tx·scale·dpr) matches the PixiJS content-container pan.
    sp.provider.setViewport({ x: -150, y: 75, scale: 2 });
    engine.markDirty();
    flushFrames(1);

    const viewports = calls.filter((c) => c.kind === 'setViewport');
    expect(viewports.length).toBeGreaterThan(0);
    expect(
      viewports.some((c) => c.kind === 'setViewport' && c.x === -75 && c.y === 37.5 && c.scale === 2),
    ).toBe(true);

    engine.destroy();
  });

  it('skips the whole frame while the WebGL context is lost (no apply/render spin)', () => {
    const { core, calls, lost } = recordingCore();
    const graph = seedGraph();
    const sp = makeStateProvider(graph);
    const presence = makePresence();
    const canvas = makeCanvas();
    const engine = new RenderCoreCanvasEngine(core, canvas);
    engine.systems.register(new SpatialIndexSystem());

    engine.init(document.createElement('div'), sp.provider, presence);
    flushFrames(1);
    calls.length = 0;

    lost.value = true;
    engine.markDirty();
    flushFrames(1);

    expect(calls.filter((c) => c.kind === 'render')).toHaveLength(0);
    expect(calls.filter((c) => c.kind === 'applyDeltas')).toHaveLength(0);

    engine.destroy();
  });

  describe('wake-loop in the JS shell (7f.2)', () => {
    it('sleeps when idle — a frame with no change queues no further rAF', () => {
      const { core } = recordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      // Drive the init-armed frame(s) to quiescence: keep flushing until the
      // loop stops re-arming (sleeps). A bounded loop guards a runaway.
      for (let i = 0; i < 10 && rafQueue.length > 0; i++) flushFrames(1);

      // Idle: the loop is asleep (no rAF queued) and produces zero further frames.
      expect(rafQueue.length).toBe(0);

      engine.destroy();
    });

    it('wakes on a state change (the JS shell push) and runs a frame', () => {
      const { core, calls } = recordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      for (let i = 0; i < 10 && rafQueue.length > 0; i++) flushFrames(1);
      calls.length = 0;

      // A state-subscription wake (the JS shell push) re-arms the loop.
      graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 321 });
      sp.fire();
      expect(rafQueue.length).toBeGreaterThan(0); // woken
      flushFrames(1);

      expect(calls.some((c) => c.kind === 'render')).toBe(true);

      engine.destroy();
    });

    it('drops the per-frame poll-diff on a drain frame (no provider re-read)', () => {
      // The 7f.2 win: a frame that wakes purely to drain a timesliced (Partial)
      // core render — nothing in the provider changed — must SKIP the poll-diff.
      // The first frame is Partial (re-arms the loop); the second is the drain.
      // Spy on DirtyTracker.poll directly — it's the per-frame diff we drop on a
      // drain frame (provider reads aren't a clean signal: ChromeProducer reads
      // getSelection on every render, drain included).
      const pollSpy = vi.spyOn(DirtyTracker.prototype, 'poll');
      const { core } = recordingCore([RENDER_PARTIAL, RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());

      // Frame 1: signaled (init markAll) → polls. render() returns Partial →
      // corePartialPending re-arms the loop for a drain frame.
      flushFrames(1);
      const pollsAfterFirst = pollSpy.mock.calls.length;
      expect(pollsAfterFirst).toBeGreaterThan(0); // polled

      // Frame 2 is the DRAIN: no wake fired, so stateDirtySignaled is false →
      // poll() is SKIPPED. The render still runs (drains the Partial), but the
      // redundant full-state diff does not.
      flushFrames(1);
      expect(pollSpy.mock.calls.length).toBe(pollsAfterFirst);

      pollSpy.mockRestore();
      engine.destroy();
    });
  });

  describe('settleToFull (deterministic drain-to-Full capture affordance)', () => {
    it('drives K Partial frames then a Full one and reports drained', () => {
      // render() returns Partial twice then Full → settleToFull loops 3 times
      // (K+1, K = 2) and reports drained.
      const { core, calls } = recordingCore([RENDER_PARTIAL, RENDER_PARTIAL, RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      const drained = engine.settleToFull();

      expect(drained).toBe(true);
      // Exactly K+1 = 3 render calls (2 Partial + the terminating Full).
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(3);
      // Each drive pushes the full per-frame work (delta + viewport + bg).
      expect(calls.some((c) => c.kind === 'applyDeltas')).toBe(true);
      expect(calls.some((c) => c.kind === 'setViewport')).toBe(true);
      expect(calls.some((c) => c.kind === 'setBackground')).toBe(true);

      engine.destroy();
    });

    it('returns true immediately when the first frame is Full (one render)', () => {
      const { core, calls } = recordingCore([RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      const drained = engine.settleToFull();

      expect(drained).toBe(true);
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(1);

      engine.destroy();
    });

    it('respects maxFrames: a never-Full core caps the loop and reports NOT drained', () => {
      // render() always returns Partial → settleToFull never reaches Full and is
      // bounded by maxFrames (proving the cap, not an infinite loop).
      const { core, calls } = recordingCore();
      // Force every render to Partial by exhausting nothing — override directly.
      core.render = (_now: number, _budget: number) => {
        calls.push({ kind: 'render', budget: _budget });
        return RENDER_PARTIAL;
      };
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      const drained = engine.settleToFull(5);

      expect(drained).toBe(false);
      // Capped at exactly maxFrames render calls — no overrun, no infinite loop.
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(5);

      engine.destroy();
    });

    it('reports NOT drained while the WebGL context is lost (no render spin)', () => {
      const { core, calls, lost } = recordingCore();
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      calls.length = 0;

      lost.value = true;
      const drained = engine.settleToFull();

      expect(drained).toBe(false);
      expect(calls.filter((c) => c.kind === 'render')).toHaveLength(0);

      engine.destroy();
    });

    it('does NOT touch the rAF loop (the natural frame-pacing axis is unaffected)', () => {
      // settleToFull must not enqueue rAF frames — it's a synchronous capture
      // step, orthogonal to the render-on-demand loop the flip gate's 9d measures.
      const { core } = recordingCore([RENDER_PARTIAL, RENDER_FULL]);
      const graph = seedGraph();
      const sp = makeStateProvider(graph);
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), sp.provider, makePresence());
      // Drain the init-armed frame so the queue is empty before we measure.
      flushFrames(1);
      const queuedBefore = rafQueue.length;

      engine.settleToFull();

      expect(rafQueue.length).toBe(queuedBefore);

      engine.destroy();
    });
  });
});
