// packages/renderer/__tests__/render-core/RenderCoreCanvasEngine.async.test.ts
//
// Async-tolerant host seams (Task F2-2): an IPC host's `applyDeltas` may return
// a Promise (the status arrives after the round-trip). The engine treats a
// pending Promise as optimistic success for the current frame and routes a LATE
// negative code into the SAME recovery ladder the sync path uses (arm a re-BULK
// next frame). The eyedropper awaits its (possibly async) sampler.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { RGBA } from '@repo/paint';
import { RenderCoreCanvasEngine } from '../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../src/render-core/RenderCoreHost';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import { EyedropperHandler } from '../../src/interactions/EyedropperHandler';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { CanvasStateProvider } from '../../src/types';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../src/core/PresenceProvider';
import { emptyComponentIndex, nodeSelection } from '../_sceneSelection';

/** Header BULK bit (see `writeHeaderV2`): flags u16 @10, BULK = bit 0. */
function isBulkBuffer(buf: ArrayBuffer): boolean {
  return (new DataView(buf).getUint16(10, true) & 0x01) === 0x01;
}

/**
 * A recording host whose `applyDeltas` returns a SCRIPTED sequence of responses
 * — each a `number` OR a `Promise<number>` — so a test can stage a late async
 * rejection deterministically. Records the bulk-ness of every apply + a render
 * counter so a test can assert the frame proceeded despite a pending Promise.
 */
function asyncRecordingCore(applyResponses: (number | Promise<number>)[]): {
  core: RenderCoreHost;
  applies: { bulk: boolean }[];
  renders: { n: number };
} {
  const applies: { bulk: boolean }[] = [];
  const renders = { n: 0 };
  const responses = [...applyResponses];
  const core: RenderCoreHost = {
    applyDeltas: (buf) => {
      applies.push({ bulk: isBulkBuffer(buf) });
      return responses.length > 0 ? responses.shift()! : 0;
    },
    setViewport: () => {},
    setChrome: () => {},
    setBackground: () => {},
    setModifier: () => {},
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    registerAsset: () => {},
    cleanModifiers: () => {},
    render: () => {
      renders.n += 1;
      return 0;
    },
    isContextLost: () => false,
    textExtents: () => null,
    layoutSnapshot: () => null,
    samplePixel: () => null,
    teardown: () => {},
  };
  return { core, applies, renders };
}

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
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  } as unknown as PresenceProvider;
}

function makeStateProvider(initial: SceneGraph): {
  provider: CanvasStateProvider;
} {
  const graph = initial;
  const subs = new Set<() => void>();
  let viewport = { x: 0, y: 0, scale: 1 };
  const provider = {
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getSelection: () => nodeSelection(),
    getComponentIndex: () => emptyComponentIndex,
    getViewport: () => viewport,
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
    getPages: () => [{ id: 'p1', name: 'Page 1' }],
    getActivePageId: () => 'p1',
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    addNode: vi.fn(),
    removeNode: vi.fn(),
    moveNode: vi.fn(),
    reorderChildren: vi.fn(),
    updateNode: vi.fn(),
    updateComponent: vi.fn(),
    updateCollectionItem: vi.fn(),
    insertCollectionItem: vi.fn(),
    removeCollectionItem: vi.fn(),
    commit: (_l: string, fn: () => void) => Promise.resolve(fn()),
    commitEphemeral: (fn: () => void) => fn(),
    select: vi.fn(),
    deselect: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: (v: Partial<typeof viewport>) => {
      viewport = { ...viewport, ...v };
    },
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    setEditingPathId: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn().mockReturnValue(null),
    removeComponent: vi.fn(),
    toggleAutoLayoutOnSelection: vi.fn(),
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    getTokenStore: () => null,
  } as unknown as CanvasStateProvider;
  return { provider };
}

let rafQueue: FrameRequestCallback[] = [];
function flushFrames(n = 1): void {
  for (let i = 0; i < n; i++) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
  }
}

/** Wait out the microtask queue so a late `applyDeltas` `.then`/`.catch` fires. */
async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  c.setPointerCapture = () => {};
  c.releasePointerCapture = () => {};
  c.hasPointerCapture = () => false;
  return c;
}

function seedGraph(): SceneGraph {
  const g = createStandaloneSceneGraph();
  g.addNode(
    createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    }),
    null,
  );
  return g;
}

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
});

describe('applyDeltas — async host tolerance (Task F2-2)', () => {
  it('routes a late async delta error into bulk recovery on the next frame', async () => {
    // init bulk OK (0), the next incremental push resolves LATE to -5 (Truncated),
    // then the recovery bulk succeeds (0).
    const { core, applies } = asyncRecordingCore([0, Promise.resolve(-5), 0]);
    const graph = seedGraph();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());
    engine.init(
      document.createElement('div'),
      makeStateProvider(graph).provider,
      makePresence(),
    );
    flushFrames(1); // init BULK — consumes the scripted 0.

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Incremental edit → applyDeltas returns Promise.resolve(-5). The frame still
    // renders (optimistic success); the negative code arrives on a microtask.
    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
    engine.markDirty();
    flushFrames(1);

    // The push that just happened was incremental (not a bulk).
    expect(applies[applies.length - 1]!.bulk).toBe(false);

    // Let the late rejection fire → it logs + arms a re-BULK for the next frame.
    await flushMicrotasks();
    expect(errorSpy).toHaveBeenCalled();

    // Drive the next frame → the recovery ladder pushed a BULK.
    flushFrames(1);
    expect(applies[applies.length - 1]!.bulk).toBe(true);

    errorSpy.mockRestore();
    engine.destroy();
  });

  it('a late applyDeltas resolution after destroy() is inert (no recovery, no throw)', async () => {
    // init bulk OK (0), then a controllable pending Promise for the incremental
    // push. The engine is destroyed BEFORE the late status arrives; when the
    // Promise then resolves to a transport error, the chained recovery reaches a
    // DESTROYED engine one microtask later and must be a harmless no-op.
    let resolveLate: (code: number) => void = () => {};
    const late = new Promise<number>((res) => {
      resolveLate = res;
    });
    const { core } = asyncRecordingCore([0, late]);
    const graph = seedGraph();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());
    engine.init(
      document.createElement('div'),
      makeStateProvider(graph).provider,
      makePresence(),
    );
    flushFrames(1); // init BULK — consumes the scripted 0.

    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 999 });
    engine.markDirty();
    flushFrames(1); // incremental push returns the pending `late` Promise.

    // Tear down BEFORE the late status arrives.
    engine.destroy();

    const markDirtySpy = vi.spyOn(engine, 'markDirty');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Late transport error resolves onto the DESTROYED engine.
    resolveLate(-100);
    await flushMicrotasks(); // if recovery ran (or threw), it would surface here.

    // No recovery side-effects: the guarded recovery early-returns, so it neither
    // logs, re-arms a BULK, nor wakes the loop via markDirty.
    expect(markDirtySpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it('treats a pending async applyDeltas as success for the current frame', () => {
    // init bulk OK (0), then a never-resolving Promise for the incremental push.
    const pending = new Promise<number>(() => {});
    const { core, applies, renders } = asyncRecordingCore([0, pending]);
    const graph = seedGraph();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());
    engine.init(
      document.createElement('div'),
      makeStateProvider(graph).provider,
      makePresence(),
    );
    flushFrames(1); // init BULK.
    const rendersAfterInit = renders.n;

    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 42 });
    engine.markDirty();
    // The pending Promise must NOT throw or stall the frame.
    expect(() => flushFrames(1)).not.toThrow();
    // The incremental push happened AND the frame still rendered.
    expect(applies[applies.length - 1]!.bulk).toBe(false);
    expect(renders.n).toBeGreaterThan(rendersAfterInit);

    engine.destroy();
  });

  it('does not report an applied settle before the native delta acknowledgement resolves', async () => {
    let acknowledge!: (code: number) => void;
    const pending = new Promise<number>((resolve) => {
      acknowledge = resolve;
    });
    const { core } = asyncRecordingCore([0, pending]);
    const graph = seedGraph();
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());
    engine.init(
      document.createElement('div'),
      makeStateProvider(graph).provider,
      makePresence(),
    );
    flushFrames(1);

    graph.updateComponent(graph.getRootIds()[0]!, 'transform', { x: 77 });
    engine.markDirty();

    let settled = false;
    const result = engine.settleToFullApplied().then((value) => {
      settled = true;
      return value;
    });
    await flushMicrotasks();
    expect(settled).toBe(false);

    acknowledge(0);
    await expect(result).resolves.toBe(true);

    engine.destroy();
  });
});

describe('native presented scene capture', () => {
  it.each(['reset', 'destroy', 'graph'] as const)(
    'rejects a presentation completing after %s invalidates its binding',
    async (action) => {
      const { core } = asyncRecordingCore([]);
      let complete!: (value: {
        hostInstance: string;
        sceneGeneration: string;
      }) => void;
      core.awaitPresentedScene = vi.fn(
        () =>
          new Promise<{hostInstance:string;sceneGeneration:string} | null>((resolve) => {
            complete = resolve;
          }),
      );
      const graph = seedGraph();
      const state = makeStateProvider(graph).provider;
      const engine = new RenderCoreCanvasEngine(core, makeCanvas());
      engine.systems.register(new SpatialIndexSystem());
      engine.init(document.createElement('div'), state, makePresence());
      const capture = engine.awaitPresentedScene(new AbortController().signal);
      for (let n = 0; n < 20; n += 1) await Promise.resolve();
      expect(core.awaitPresentedScene).toHaveBeenCalledOnce();
      if (action === 'reset') await engine.beginReset();
      else if (action === 'destroy') engine.destroy();
      else state.getGraph = () => seedGraph();
      complete({ hostInstance: 'native-1', sceneGeneration: '9' });
      expect(await capture).toBe(false);
      if (action !== 'destroy') engine.destroy();
    },
  );

  it('cannot substitute an applied delta ACK for an absent presentation capability', async () => {
    const { core } = asyncRecordingCore([]);
    const engine = new RenderCoreCanvasEngine(core, makeCanvas());
    engine.systems.register(new SpatialIndexSystem());
    engine.init(
      document.createElement('div'),
      makeStateProvider(seedGraph()).provider,
      makePresence(),
    );
    expect(await engine.settleToFullApplied()).toBe(true);
    expect(await engine.awaitPresentedScene(new AbortController().signal)).toBe(
      false,
    );
    engine.destroy();
  });
});

function makeEyedropperContext(): SharedEngineContext {
  return {
    canvas: makeCanvas(),
    state: { setCursor: () => {} },
  } as unknown as SharedEngineContext;
}

describe('EyedropperHandler — awaited sampler (Task F2-2)', () => {
  it('awaits an async sampler and delivers the color to onPick', async () => {
    const rgba: RGBA = { r: 0.1, g: 0.2, b: 0.3, a: 1 };
    const handler = new EyedropperHandler((_x, _y) => Promise.resolve(rgba));
    handler.init(makeEyedropperContext());
    const picked: RGBA[] = [];
    handler.activate(
      (c) => picked.push(c),
      () => {},
    );

    handler.onPointerDown(
      { clientX: 10, clientY: 20 } as PointerEvent,
      makeCanvas(),
    );
    await flushMicrotasks();

    expect(picked).toEqual([rgba]);
    handler.destroy();
  });

  it('still delivers a sync sampler result unchanged', async () => {
    const rgba: RGBA = { r: 0.5, g: 0.6, b: 0.7, a: 1 };
    const handler = new EyedropperHandler((_x, _y) => rgba);
    handler.init(makeEyedropperContext());
    const picked: RGBA[] = [];
    handler.activate(
      (c) => picked.push(c),
      () => {},
    );

    handler.onPointerDown(
      { clientX: 5, clientY: 6 } as PointerEvent,
      makeCanvas(),
    );
    await flushMicrotasks();

    expect(picked).toEqual([rgba]);
    handler.destroy();
  });
});
