import { afterEach, describe, it, expect, vi } from 'vitest';
import { markInputDismissal, type CanvasClickAction } from '@repo/shared';
import {
  InteractionLayer,
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from '../../src/interactions/InteractionLayer';
import {
  drainInteractionEventCosts,
  noteInteractionOp,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { EyedropperHandler } from '../../src/interactions/EyedropperHandler';
import { NavigationHandler } from '../../src/interactions/handlers/NavigationHandler';
import { PenCreationHandler } from '../../src/interactions/handlers/PenCreationHandler';
import { WorldTransformCache } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { componentLayerId, type SceneTarget } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import {
  nodeIdsFromTargets,
  nodeSelection,
  targetSelection,
} from '../_sceneSelection';
import {
  InputLatencyProbe,
  installInputLatencyProbe,
} from '../../src/render-core/latency';

const layers: InteractionLayer[] = [];

function createLayer(): InteractionLayer {
  const layer = new InteractionLayer();
  layers.push(layer);
  return layer;
}

afterEach(() => {
  setInteractionCostRecording(false);
  for (const layer of layers.splice(0)) layer.destroy();
  vi.restoreAllMocks();
});

class MockHandler extends BaseInputHandler {
  readonly name = 'mock';
  readonly priority;
  handleCalled = false;
  moves: number[] = [];
  ups: number[] = [];
  cancellations: string[] = [];
  active = false;

  constructor(
    priority: number,
    private shouldHandle: boolean,
  ) {
    super();
    this.priority = priority;
  }

  canHandle(): boolean {
    return this.shouldHandle;
  }
  onPointerDown(_event?: PointerEvent): void {
    this.handleCalled = true;
    this.active = true;
  }
  onPointerMove(event: PointerEvent): void {
    this.moves.push(event.pointerId);
  }
  onPointerUp(event: PointerEvent): void {
    this.ups.push(event.pointerId);
    this.active = false;
  }
  onCancel(reason: string): void {
    this.cancellations.push(reason);
    this.active = false;
  }
  isInteractionActive(): boolean {
    return this.active;
  }
}

class DefaultCancelHandler extends BaseInputHandler {
  readonly name = 'default-cancel';
  readonly priority = 10;
  terminalEvents: string[] = [];
  canHandle(): boolean {
    return true;
  }
  onPointerDown(): void {}
  onPointerMove(): void {}
  onPointerUp(event: PointerEvent): void {
    this.terminalEvents.push(event.type);
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

class EscapeHandler extends MockHandler {
  escapedPointerEvents: PointerEvent[] = [];

  constructor(private readonly resolution: EscapeResolution) {
    super(10, true);
  }

  override onEscape(context: EscapeContext): EscapeResolution {
    this.escapedPointerEvents.push(context.pointerEvent);
    return this.resolution;
  }
}

type ContextOptions = {
  activeTool?: { activeTool: string; activeSubTool: string };
  editingNodeId?: string | null;
  editingPathId?: string | null;
  graph?: object;
  selectedIds?: string[];
  selectedTargets?: SceneTarget[];
};

function context(options: ContextOptions = {}) {
  const canvas = document.createElement('canvas');
  const interactionTasks = new InteractionTaskScope();
  let pageId = 'page-a';
  let graph = options.graph ?? {};
  let listener: (() => void) | undefined;
  let keydownListener: ((event: KeyboardEvent) => void) | undefined;
  let activeTool = options.activeTool ?? {
    activeTool: 'move',
    activeSubTool: 'move',
  };
  let editingNodeId = options.editingNodeId ?? null;
  let editingPathId = options.editingPathId ?? null;
  const selectedIds = new Set(options.selectedIds ?? []);
  const selectedTargets = options.selectedTargets ?? [];
  let clearSelectionCalls = 0;
  let exitEditingCalls = 0;
  let renderRequests = 0;

  const pressEscape = ({
    repeat = false,
    target = canvas,
    altKey = false,
    ctrlKey = false,
    metaKey = false,
    shiftKey = false,
  }: {
    repeat?: boolean;
    target?: EventTarget | null;
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  } = {}): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      repeat,
      altKey,
      ctrlKey,
      metaKey,
      shiftKey,
      cancelable: true,
    });
    Object.defineProperty(event, 'target', { value: target });
    keydownListener?.(event);
    return event;
  };

  return {
    canvas,
    state: {
      getActivePageId: () => pageId,
      getViewport: () => ({ scale: 1 }),
      isEditable: () => true,
      getGraph: () => graph,
      getActiveTool: () => activeTool,
      setActiveSubTool: (tool: string, subTool: string) => {
        activeTool = { activeTool: tool, activeSubTool: subTool };
      },
      getEditingState: () => ({
        nodeId: editingNodeId,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getEditingPathId: () => editingPathId,
      setEditingPathId: (id: string | null) => {
        editingPathId = id;
      },
      getSelection: () =>
        selectedTargets.length > 0
          ? targetSelection(selectedTargets)
          : nodeSelection(selectedIds),
      clearSelection: () => {
        clearSelectionCalls += 1;
        selectedIds.clear();
        selectedTargets.length = 0;
      },
      subscribe: vi.fn((next: () => void) => {
        listener = next;
        return () => {
          listener = undefined;
        };
      }),
    },
    interactionTasks,
    requestRender: () => {
      renderRequests += 1;
    },
    getPlugin: () => undefined,
    keyboard: {
      onKeydown: (next: (event: KeyboardEvent) => void) => {
        keydownListener = next;
        return () => {
          keydownListener = undefined;
        };
      },
    },
    textEditing: {
      exitEditing: () => {
        exitEditingCalls += 1;
        editingNodeId = null;
      },
    },
    swapPage: (nextGraph: object = {}) => {
      pageId = 'page-b';
      graph = nextGraph;
      listener?.();
    },
    changePage: () => {
      pageId = 'page-b';
      listener?.();
    },
    changeGraph: (nextGraph: object) => {
      graph = nextGraph;
      listener?.();
    },
    pressEscape,
    activeTool: () => activeTool,
    selectedIds: () => [...selectedIds],
    editingPathId: () => editingPathId,
    exitEditingCalls: () => exitEditingCalls,
    clearSelectionCalls: () => clearSelectionCalls,
    renderRequests: () => renderRequests,
  };
}

function pointer(type: string, pointerId: number, buttons = 0): PointerEvent {
  return new PointerEvent(type, { pointerId, buttons });
}

function realPenCoordinator() {
  const graph = createStandaloneSceneGraph();
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
  } as DOMRect);
  const selectedIds = new Set<string>();
  const keydownListeners = new Set<(event: KeyboardEvent) => void>();
  let activeTool = { activeTool: 'pen', activeSubTool: 'pen' };
  const state = {
    getActivePageId: () => 'page-a',
    isEditable: () => true,
    getGraph: () => graph,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => activeTool,
    setActiveTool: (tool: string) => {
      activeTool = { activeTool: tool, activeSubTool: tool };
    },
    setActiveSubTool: (tool: string, subTool: string) => {
      activeTool = { activeTool: tool, activeSubTool: subTool };
    },
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getEditingPathId: () => null,
    setEditingPathId: vi.fn(),
    getSelection: () => nodeSelection(selectedIds),
    select: (targets: Parameters<CanvasStateProvider['select']>[0]) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
    },
    clearSelection: () => selectedIds.clear(),
    commit: async (_label: string, action: (scene: typeof graph) => void) => {
      graph.batchUpdate(() => action(graph));
    },
    subscribe: () => () => {},
  };
  const ctx = {
    canvas,
    state,
    localScene: new LocalScene(graph),
    presence: { getLocalPresence: () => null },
    worldTransformCache: new WorldTransformCache(),
    interactionTasks: new InteractionTaskScope(),
    requestRender: () => {},
    keyboard: {
      onKeydown: (listener: (event: KeyboardEvent) => void) => {
        keydownListeners.add(listener);
        return () => keydownListeners.delete(listener);
      },
      onKeyup: () => () => {},
    },
    getPlugin: () => undefined,
  };
  const layer = createLayer();
  layer.register(new PenCreationHandler());
  layer.initAll(ctx as never);

  const routeClick = (x: number, y: number): void => {
    layer.route(
      new PointerEvent('pointerdown', {
        pointerId: 1,
        button: 0,
        buttons: 1,
        clientX: x,
        clientY: y,
      }),
      canvas,
    );
    layer.route(
      new PointerEvent('pointerup', {
        pointerId: 1,
        button: 0,
        buttons: 0,
        clientX: x,
        clientY: y,
      }),
      canvas,
    );
  };
  const pressKey = (key: string): void => {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    for (const listener of [...keydownListeners]) listener(event);
  };

  return {
    graph,
    selectedIds,
    routeClick,
    pressKey,
    activeTool: () => activeTool,
  };
}

describe('InteractionLayer', () => {
  it('routes to highest priority handler that canHandle', () => {
    const layer = createLayer();
    const low = new MockHandler(10, true);
    const high = new MockHandler(100, true);
    layer.register(low);
    layer.register(high);
    layer.initAll(context() as any);

    layer.route(
      new PointerEvent('pointerdown'),
      document.createElement('canvas'),
    );
    expect(high.handleCalled).toBe(true);
    expect(low.handleCalled).toBe(false);
  });

  it('skips handlers that cannot handle', () => {
    const layer = createLayer();
    const skip = new MockHandler(100, false);
    const handle = new MockHandler(10, true);
    layer.register(skip);
    layer.register(handle);
    layer.initAll(context() as any);

    layer.route(
      new PointerEvent('pointerdown'),
      document.createElement('canvas'),
    );
    expect(skip.handleCalled).toBe(false);
    expect(handle.handleCalled).toBe(true);
  });

  it('owns one pointer stream and rejects events from foreign pointers', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(context() as any);
    const canvas = document.createElement('canvas');

    layer.route(pointer('pointerdown', 7), canvas);
    layer.route(pointer('pointermove', 8), canvas);
    layer.route(pointer('pointerup', 8), canvas);
    layer.route(pointer('pointermove', 7), canvas);
    layer.route(pointer('pointerup', 7), canvas);

    expect(handler.moves).toEqual([7]);
    expect(handler.ups).toEqual([7]);
  });

  it('pointercancel cancels without pointer-up commit', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(context() as any);
    const canvas = document.createElement('canvas');

    layer.route(pointer('pointerdown', 3), canvas);
    layer.route(pointer('pointercancel', 3), canvas);

    expect(handler.cancellations).toEqual(['pointer-cancel']);
    expect(handler.ups).toEqual([]);
  });

  it('lost capture while the button remains pressed cancels without committing', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(context() as any);
    const canvas = document.createElement('canvas');

    layer.route(pointer('pointerdown', 3, 1), canvas);
    layer.route(pointer('lostpointercapture', 3, 1), canvas);

    expect(handler.cancellations).toEqual(['lost-capture']);
    expect(handler.ups).toEqual([]);
  });

  it('lost capture after button release finishes once when it precedes pointerup', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(context() as any);
    const canvas = document.createElement('canvas');

    layer.route(pointer('pointerdown', 3, 1), canvas);
    layer.route(pointer('lostpointercapture', 3, 0), canvas);
    layer.route(pointer('pointerup', 3, 0), canvas);

    expect(handler.cancellations).toEqual([]);
    expect(handler.ups).toEqual([3]);
  });

  it('cancels an interaction immediately when the active page changes', () => {
    const ctx = context();
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 2), ctx.canvas);
    ctx.swapPage();

    expect(handler.cancellations).toEqual(['context-changed']);
  });

  it('normalizes context teardown to pointercancel for handlers using the base contract', () => {
    const ctx = context();
    const layer = createLayer();
    const handler = new DefaultCancelHandler();
    layer.register(handler);
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 9), ctx.canvas);
    ctx.swapPage();

    expect(handler.terminalEvents).toEqual(['pointercancel']);
  });

  it('destroy cancels before plugin teardown and never converts teardown into pointer-up', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);
    layer.route(pointer('pointerdown', 1), ctx.canvas);

    layer.destroy();

    expect(handler.cancellations).toEqual(['destroy']);
    expect(handler.ups).toEqual([]);
  });

  it('window blur cancels the active interaction and ignores late pointer termination', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 4, 1), ctx.canvas);
    window.dispatchEvent(new Event('blur'));
    layer.route(pointer('lostpointercapture', 4, 0), ctx.canvas);
    layer.route(pointer('pointerup', 4, 0), ctx.canvas);

    expect(handler.cancellations).toEqual(['window-blur']);
    expect(handler.ups).toEqual([]);
  });

  it('pagehide cancels the active interaction', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 5, 1), ctx.canvas);
    window.dispatchEvent(new Event('pagehide'));

    expect(handler.cancellations).toEqual(['page-hidden']);
    expect(handler.ups).toEqual([]);
  });

  it('visibilitychange cancels only when the document becomes hidden', () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);
    const visibility = vi.spyOn(document, 'visibilityState', 'get');

    layer.route(pointer('pointerdown', 6, 1), ctx.canvas);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(handler.cancellations).toEqual([]);

    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    expect(handler.cancellations).toEqual(['page-hidden']);
    expect(handler.ups).toEqual([]);
  });

  it('declares canvas pointer ownership before any gesture starts', () => {
    const layer = createLayer();
    const ctx = context();
    layer.initAll(ctx as any);

    expect(ctx.canvas.style.touchAction).toBe('none');
  });

  it('freezes new input, cancels the active gesture, and drains async terminal work', async () => {
    let finish!: () => void;
    const terminal = new Promise<void>((resolve) => {
      finish = resolve;
    });
    class AsyncHandler extends MockHandler {
      override onPointerUp(event: PointerEvent): Promise<void> {
        super.onPointerUp(event);
        return terminal;
      }
    }

    const layer = createLayer();
    const handler = new AsyncHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 12, 1), ctx.canvas);
    layer.route(pointer('pointerup', 12, 0), ctx.canvas);

    let resetStarted = false;
    const reset = layer.beginReset().then(() => {
      resetStarted = true;
    });
    layer.route(pointer('pointerdown', 13, 1), ctx.canvas);

    await Promise.resolve();
    expect(resetStarted).toBe(false);
    expect(handler.handleCalled).toBe(true);

    finish();
    await reset;
    expect(resetStarted).toBe(true);

    layer.endReset();
    handler.handleCalled = false;
    layer.route(pointer('pointerdown', 14, 1), ctx.canvas);
    expect(handler.handleCalled).toBe(true);
  });

  it('binds a delayed handler input only after its committed graph mutation settles', async () => {
    const commit = deferred<void>();
    let sceneRevision = 11;
    const graph = { getVersion: () => sceneRevision };
    class DelayedMutationHandler extends MockHandler {
      latencyGesture(): 'drag' {
        return 'drag';
      }
      override onPointerDown(): Promise<void> {
        super.onPointerDown();
        return commit.promise.then(() => {
          sceneRevision = 12;
        });
      }
    }

    const layer = createLayer();
    const handler = new DelayedMutationHandler(10, true);
    const ctx = context();
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(handler);
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        isEditable: () => true,
        getGraph: () => graph,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    layer.route(pointer('pointerdown', 19, 1), ctx.canvas);

    expect(probe.latestPendingIdentity()).toBeNull();
    commit.resolve();
    await vi.waitFor(() =>
      expect(probe.latestPendingIdentity()).toEqual({
        inputSeq: 1,
        sceneRevision: 12,
        viewportRevision: 1,
      }),
    );
    uninstall();
  });

  it.each([
    ['page-only', (ctx: ReturnType<typeof context>) => ctx.changePage()],
    [
      'graph-only',
      (ctx: ReturnType<typeof context>) =>
        ctx.changeGraph({ getVersion: () => 99 }),
    ],
  ] as const)(
    'cancels every old-context measured input after a cleared handler observes a %s mismatch',
    async (_mismatch, changeContext) => {
      const commit = deferred<void>();
      const graph = { getVersion: () => 11 };
      class ProductionLikeSelectionHandler extends MockHandler {
        latencyGesture(): 'selection' {
          return 'selection';
        }
        override onPointerUp(event: PointerEvent): Promise<void> {
          super.onPointerUp(event);
          return commit.promise;
        }
      }

      const layer = createLayer();
      const handler = new ProductionLikeSelectionHandler(10, true);
      const ctx = context({ graph });
      let viewport = { x: 0, y: 0, scale: 1 };
      const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
      probe.setEnabled(true);
      const uninstall = installInputLatencyProbe(ctx.canvas, probe);
      layer.register(handler);
      layer.initAll({
        ...ctx,
        state: {
          ...ctx.state,
          getViewport: () => viewport,
        },
      } as never);

      layer.route(pointer('pointerdown', 22, 1), ctx.canvas);
      expect(probe.latestPendingIdentity()).toEqual({
        inputSeq: 1,
        sceneRevision: 11,
        viewportRevision: 1,
      });

      layer.route(pointer('pointerup', 22, 0), ctx.canvas);
      expect(handler.isInteractionActive()).toBe(false);
      viewport = { x: 100, y: 100, scale: 2 };
      changeContext(ctx);

      expect(probe.takeResolvedSamples()).toEqual([
        {
          kind: 'unsupported',
          inputSeq: 1,
          sceneRevision: 11,
          viewportRevision: 1,
          gesture: 'selection',
        },
        {
          kind: 'unsupported',
          inputSeq: 2,
          gesture: 'selection',
        },
      ]);
      expect(probe.latestPendingIdentity()).toBeNull();
      expect(probe.claimLatestPendingIdentity()).toBeNull();
      expect(
        probe.onPresentedFrame(
          {
            inputSeq: 1,
            sceneRevision: 11,
            viewportRevision: 1,
            frameId: 44,
            presentedAtMs: 8,
          },
          performance.now(),
        ),
      ).toEqual([]);

      commit.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(probe.takeResolvedSamples()).toEqual([]);
      expect(probe.claimLatestPendingIdentity()).toBeNull();
      uninstall();
    },
  );

  it('binds a delayed pointer-up reservation when its interaction owner is unchanged', async () => {
    const commit = deferred<void>();
    let sceneRevision = 11;
    const graph = { getVersion: () => sceneRevision };
    class DelayedPointerUpHandler extends MockHandler {
      latencyGesture(event: PointerEvent): 'drag' | null {
        return event.type === 'pointerup' ? 'drag' : null;
      }
      override onPointerUp(event: PointerEvent): Promise<void> {
        super.onPointerUp(event);
        return commit.promise.then(() => {
          sceneRevision = 12;
        });
      }
    }

    const layer = createLayer();
    const ctx = context({ graph });
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(new DelayedPointerUpHandler(10, true));
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    layer.route(pointer('pointerdown', 23, 1), ctx.canvas);
    layer.route(pointer('pointerup', 23, 0), ctx.canvas);
    commit.resolve();

    await vi.waitFor(() =>
      expect(probe.latestPendingIdentity()).toEqual({
        inputSeq: 1,
        sceneRevision: 12,
        viewportRevision: 1,
      }),
    );
    uninstall();
  });

  it('keeps synchronous pointer-up reservation binding unchanged', () => {
    const graph = { getVersion: () => 11 };
    class SynchronousPointerUpHandler extends MockHandler {
      latencyGesture(event: PointerEvent): 'drag' | null {
        return event.type === 'pointerup' ? 'drag' : null;
      }
    }

    const layer = createLayer();
    const ctx = context({ graph });
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(new SynchronousPointerUpHandler(10, true));
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    layer.route(pointer('pointerdown', 26, 1), ctx.canvas);
    layer.route(pointer('pointerup', 26, 0), ctx.canvas);

    expect(probe.latestPendingIdentity()).toEqual({
      inputSeq: 1,
      sceneRevision: 11,
      viewportRevision: 1,
    });
    uninstall();
  });

  it('cancels a measured reservation before rethrowing a synchronous handler error', () => {
    const handlerError = new Error('synchronous handler failure');
    class ThrowingHandler extends MockHandler {
      latencyGesture(): 'drag' {
        return 'drag';
      }
      override onPointerDown(): never {
        throw handlerError;
      }
    }

    const layer = createLayer();
    const ctx = context({ graph: { getVersion: () => 11 } });
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(new ThrowingHandler(10, true));
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    let thrown: unknown;
    try {
      layer.route(pointer('pointerdown', 24, 1), ctx.canvas);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(handlerError);
    expect(probe.takeResolvedSamples()).toEqual([
      {
        kind: 'unsupported',
        inputSeq: 1,
        gesture: 'drag',
      },
    ]);

    layer.destroy();
    expect(probe.takeResolvedSamples()).toEqual([]);
    uninstall();
  });

  it('terminalizes a delayed reservation when reading its visual identity throws', async () => {
    const commit = deferred<void>();
    const contextError = new Error('graph read failed');
    const graph = { getVersion: () => 11 };
    let failGraphRead = false;
    class DelayedMutationHandler extends MockHandler {
      latencyGesture(): 'drag' {
        return 'drag';
      }
      override onPointerDown(): Promise<void> {
        super.onPointerDown();
        return commit.promise;
      }
    }

    const layer = createLayer();
    const ctx = context({ graph });
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(new DelayedMutationHandler(10, true));
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        isEditable: () => true,
        getGraph: () => {
          if (failGraphRead) throw contextError;
          return graph;
        },
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    layer.route(pointer('pointerdown', 25, 1), ctx.canvas);
    failGraphRead = true;
    commit.resolve();

    await vi.waitFor(() =>
      expect(probe.takeResolvedSamples()).toEqual([
        {
          kind: 'unsupported',
          inputSeq: 1,
          gesture: 'drag',
        },
      ]),
    );
    expect(probe.latestPendingIdentity()).toBeNull();
    uninstall();
  });

  it('terminalizes a rejected delayed handler without binding stale visual identity', async () => {
    const commit = deferred<void>();
    const graph = { getVersion: () => 11 };
    class RejectedMutationHandler extends MockHandler {
      latencyGesture(): 'drag' {
        return 'drag';
      }
      override onPointerDown(): Promise<void> {
        super.onPointerDown();
        return commit.promise;
      }
    }

    const loggedError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const layer = createLayer();
    const ctx = context();
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(new RejectedMutationHandler(10, true));
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        isEditable: () => true,
        getGraph: () => graph,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    layer.route(pointer('pointerdown', 20, 1), ctx.canvas);
    commit.reject(new Error('commit rejected'));

    await vi.waitFor(() =>
      expect(probe.takeResolvedSamples()).toEqual([
        {
          kind: 'unsupported',
          inputSeq: 1,
          gesture: 'drag',
        },
      ]),
    );
    expect(probe.latestPendingIdentity()).toBeNull();
    expect(loggedError).toHaveBeenCalledOnce();
    expect(loggedError).toHaveBeenCalledWith(
      '[InteractionLayer] async handler failed',
      expect.objectContaining({ message: 'commit rejected' }),
    );
    uninstall();
  });

  it('cancels an unsettled input reservation on teardown and ignores its late settlement', async () => {
    const commit = deferred<void>();
    let sceneRevision = 11;
    const graph = { getVersion: () => sceneRevision };
    class TornDownMutationHandler extends MockHandler {
      latencyGesture(): 'drag' {
        return 'drag';
      }
      override onPointerDown(): Promise<void> {
        super.onPointerDown();
        return commit.promise.then(() => {
          sceneRevision = 12;
        });
      }
    }

    const layer = createLayer();
    const ctx = context();
    const probe = new InputLatencyProbe({ supportsPresentedFrames: true });
    probe.setEnabled(true);
    const uninstall = installInputLatencyProbe(ctx.canvas, probe);
    layer.register(new TornDownMutationHandler(10, true));
    layer.initAll({
      ...ctx,
      state: {
        ...ctx.state,
        isEditable: () => true,
        getGraph: () => graph,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      },
    } as never);

    layer.route(pointer('pointerdown', 21, 1), ctx.canvas);
    layer.destroy();

    expect(probe.takeResolvedSamples()).toEqual([
      {
        kind: 'unsupported',
        inputSeq: 1,
        gesture: 'drag',
      },
    ]);
    commit.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(probe.latestPendingIdentity()).toBeNull();
    expect(probe.takeResolvedSamples()).toEqual([]);
    uninstall();
  });

  it('cancels an in-flight gesture with the reset reason', async () => {
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 15, 1), ctx.canvas);
    await layer.beginReset();

    expect(handler.cancellations).toEqual(['reset']);
  });

  it('tracks and drains asynchronous cancellation settlement during reset', async () => {
    const terminal = deferred<void>();
    class AsyncCancelHandler extends MockHandler {
      override onCancel(reason: string): Promise<void> {
        super.onCancel(reason);
        return terminal.promise;
      }
    }
    const layer = createLayer();
    const handler = new AsyncCancelHandler(10, true);
    const ctx = context();
    layer.register(handler);
    layer.initAll(ctx as any);
    layer.route(pointer('pointerdown', 18, 1), ctx.canvas);

    let resetSettled = false;
    const reset = layer.beginReset().then(() => {
      resetSettled = true;
    });
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
    }

    expect(handler.cancellations).toEqual(['reset']);
    expect(resetSettled).toBe(false);
    terminal.resolve();
    await reset;
    expect(resetSettled).toBe(true);
  });

  it('freezes input before invoking cancellation callbacks', async () => {
    const layer = createLayer();
    const ctx = context();
    let pointerDowns = 0;
    class ReentrantCancelHandler extends MockHandler {
      override onPointerDown(): void {
        super.onPointerDown();
        pointerDowns += 1;
      }
      override onCancel(reason: string): void {
        super.onCancel(reason);
        layer.route(pointer('pointerdown', 17, 1), ctx.canvas);
      }
    }
    const handler = new ReentrantCancelHandler(10, true);
    layer.register(handler);
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 16, 1), ctx.canvas);
    await layer.beginReset();

    expect(pointerDowns).toBe(1);
    expect(handler.cancellations).toEqual(['reset']);
  });

  it('unwinds creation tool, then selection, one Escape press at a time', () => {
    const ctx = context({
      activeTool: { activeTool: 'shapes', activeSubTool: 'rect' },
      selectedIds: ['shape-1'],
    });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();
    expect(ctx.activeTool()).toEqual({
      activeTool: 'move',
      activeSubTool: 'move',
    });
    expect(ctx.selectedIds()).toEqual(['shape-1']);

    ctx.pressEscape();
    expect(ctx.selectedIds()).toEqual([]);
  });

  it('clears a selected logical instance layer on Escape', () => {
    const ctx = context({
      selectedTargets: [
        {
          kind: 'instance-layer',
          instanceId: 'button-instance',
          layerPath: [componentLayerId('label')],
        },
      ],
    });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();

    expect(ctx.clearSelectionCalls()).toBe(1);
  });

  it.each([
    ['Move / Hand', 'move', 'hand'],
    ['Frame', 'frame', 'frame'],
    ['Frame / Slice', 'frame', 'slice'],
    ['Section', 'section', 'section'],
    ['Rectangle', 'shapes', 'rect'],
    ['Ellipse', 'shapes', 'ellipse'],
    ['Polygon', 'shapes', 'polygon'],
    ['Star', 'shapes', 'star'],
    ['Line', 'shapes', 'line'],
    ['Arrow', 'shapes', 'arrow'],
    ['Pen', 'pen', 'pen'],
    ['Pencil', 'pen', 'pencil'],
    ['Text', 'text', 'text'],
    ['Comment', 'comment', 'comment'],
    ['Components', 'components', 'components'],
  ])(
    'resets %s to move/move while preserving selection',
    (_label, tool, subTool) => {
      const ctx = context({
        activeTool: { activeTool: tool, activeSubTool: subTool },
        selectedIds: ['shape-1'],
      });
      const layer = createLayer();
      layer.initAll(ctx as never);

      ctx.pressEscape();

      expect(ctx.activeTool()).toEqual({
        activeTool: 'move',
        activeSubTool: 'move',
      });
      expect(ctx.selectedIds()).toEqual(['shape-1']);
    },
  );

  it('lets Escape clear Pen selection after Enter committed the path and returned to Move', async () => {
    const pen = realPenCoordinator();
    pen.routeClick(10, 10);
    pen.routeClick(80, 30);

    pen.pressKey('Enter');
    await vi.waitFor(() => expect(pen.graph.getAllNodes().size).toBe(1));
    await vi.waitFor(() =>
      expect(pen.activeTool()).toEqual({
        activeTool: 'move',
        activeSubTool: 'move',
      }),
    );
    expect(pen.selectedIds.size).toBe(1);

    pen.pressKey('Escape');

    expect(pen.selectedIds).toEqual(new Set());
  });

  it('lets Escape reset Pen after Backspace removes the final staged point', () => {
    const pen = realPenCoordinator();
    pen.routeClick(10, 10);

    pen.pressKey('Backspace');
    expect(pen.graph.getAllNodes().size).toBe(0);
    expect(pen.activeTool()).toEqual({
      activeTool: 'pen',
      activeSubTool: 'pen',
    });

    pen.pressKey('Escape');

    expect(pen.activeTool()).toEqual({
      activeTool: 'move',
      activeSubTool: 'move',
    });
  });

  it.each([
    ['drops one staged point', [[10, 10]], 0, 0],
    [
      'commits a two-point open path',
      [
        [10, 10],
        [80, 30],
      ],
      1,
      1,
    ],
  ] as const)(
    'active Pen Escape %s and leaves Pen selected',
    async (_label, points, expectedNodes, expectedSelection) => {
      const pen = realPenCoordinator();
      for (const [x, y] of points) pen.routeClick(x, y);

      pen.pressKey('Escape');

      await vi.waitFor(() =>
        expect(pen.graph.getAllNodes().size).toBe(expectedNodes),
      );
      await vi.waitFor(() =>
        expect(pen.selectedIds.size).toBe(expectedSelection),
      );
      expect(pen.activeTool()).toEqual({
        activeTool: 'pen',
        activeSubTool: 'pen',
      });
    },
  );

  it('ignores repeated Escape keydown events', () => {
    const ctx = context({
      activeTool: { activeTool: 'move', activeSubTool: 'hand' },
    });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape({ repeat: true });

    expect(ctx.activeTool()).toEqual({
      activeTool: 'move',
      activeSubTool: 'hand',
    });
  });

  it.each([
    ['Alt', { altKey: true }],
    ['Control', { ctrlKey: true }],
    ['Meta', { metaKey: true }],
    ['Shift', { shiftKey: true }],
  ] as const)('handles Escape while %s remains held', (_modifier, keys) => {
    const ctx = context();
    const handler = new EscapeHandler({ handled: true, releasePointer: true });
    const layer = createLayer();
    layer.register(handler);
    layer.initAll(ctx as never);
    layer.route(pointer('pointerdown', 1, 1), ctx.canvas);

    ctx.pressEscape(keys);

    expect(handler.escapedPointerEvents).toHaveLength(1);
  });

  it('leaves editable DOM targets to their local UI', () => {
    const ctx = context({
      activeTool: { activeTool: 'shapes', activeSubTool: 'rect' },
    });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape({ target: document.createElement('input') });

    expect(ctx.activeTool()).toEqual({
      activeTool: 'shapes',
      activeSubTool: 'rect',
    });
  });

  it('exits text editing before resetting the active tool', () => {
    const ctx = context({
      activeTool: { activeTool: 'shapes', activeSubTool: 'rect' },
      editingNodeId: 'text-1',
    });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();

    expect(ctx.exitEditingCalls()).toBe(1);
    expect(ctx.activeTool()).toEqual({
      activeTool: 'shapes',
      activeSubTool: 'rect',
    });
  });

  it('exits idle path editing before resetting the active tool', () => {
    const ctx = context({
      activeTool: { activeTool: 'shapes', activeSubTool: 'rect' },
      editingPathId: 'path-1',
    });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();

    expect(ctx.editingPathId()).toBeNull();
    expect(ctx.activeTool()).toEqual({
      activeTool: 'shapes',
      activeSubTool: 'rect',
    });
  });

  it('does nothing when idle move is already active without a selection', () => {
    const ctx = context();
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();

    expect(ctx.activeTool()).toEqual({
      activeTool: 'move',
      activeSubTool: 'move',
    });
    expect(ctx.clearSelectionCalls()).toBe(0);
  });

  it('clears nested and mixed-parent selections directly', () => {
    const ctx = context({ selectedIds: ['child-1', 'parent-2', 'sibling-3'] });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();

    expect(ctx.selectedIds()).toEqual([]);
    expect(ctx.clearSelectionCalls()).toBe(1);
  });

  it('scopes pending Escape to its pointer stream and ignores late pointerup', async () => {
    const pending = deferred<void>();
    const nextPending = deferred<void>();
    const reenteredPending = deferred<void>();
    const resolution: EscapeResolution = {
      handled: true,
      releasePointer: true,
      task: pending.promise,
    };
    const handler = new EscapeHandler(resolution);
    const downs = vi.spyOn(handler, 'onPointerDown');
    const ctx = context({ selectedIds: ['shape-1'] });
    const layer = createLayer();
    layer.register(handler);
    layer.initAll(ctx as never);
    layer.route(pointer('pointerdown', 1, 1), ctx.canvas);

    ctx.pressEscape();
    layer.route(pointer('pointerup', 1, 0), ctx.canvas);
    ctx.pressEscape();

    expect(handler.escapedPointerEvents).toHaveLength(1);
    expect(handler.escapedPointerEvents[0]?.type).toBe('pointerup');
    expect(handler.ups).toEqual([]);
    expect(ctx.selectedIds()).toEqual(['shape-1']);

    // The next accepted pointer stream owns its own Escape even while the
    // previous stream's terminal action is still settling.
    resolution.task = nextPending.promise;
    layer.route(pointer('pointerdown', 2, 1), ctx.canvas);
    const onEscape = handler.onEscape.bind(handler);
    vi.spyOn(handler, 'onEscape').mockImplementationOnce((escape) => {
      const result = onEscape(escape);
      layer.route(pointer('pointerdown', 2, 1), ctx.canvas);
      return result;
    });
    ctx.pressEscape();
    expect(handler.escapedPointerEvents).toHaveLength(2);
    expect(downs).toHaveBeenCalledTimes(3);
    // The synchronous callback has already accepted a newer stream; neither
    // the old release nor its pending task may take that stream's ownership.
    resolution.task = reenteredPending.promise;
    ctx.pressEscape();
    layer.route(pointer('pointerup', 2, 0), ctx.canvas);
    expect(handler.escapedPointerEvents).toHaveLength(3);
    expect(handler.ups).toEqual([]);

    pending.resolve();
    nextPending.resolve();
    await Promise.all([pending.promise, nextPending.promise]);
    await Promise.resolve();
    ctx.pressEscape();
    expect(handler.escapedPointerEvents).toHaveLength(3);
    expect(ctx.selectedIds()).toEqual(['shape-1']);

    // An older completion cannot unlock the newer stream's finalization.
    reenteredPending.resolve();
    await reenteredPending.promise;
    await Promise.resolve();
    ctx.pressEscape();
    expect(ctx.selectedIds()).toEqual([]);
  });

  it('dispatches Escape once to an activated Eyedropper without a pointer gesture', () => {
    const ctx = context({
      activeTool: { activeTool: 'shapes', activeSubTool: 'rect' },
    });
    ctx.keyboard.onKeydown = (listener) => {
      document.addEventListener('keydown', listener);
      return () => document.removeEventListener('keydown', listener);
    };
    Object.assign(ctx.state, { setCursor: vi.fn() });

    const handler = new EyedropperHandler(() => null);
    const cancelled = vi.fn();
    const layer = createLayer();
    layer.register(handler);
    layer.initAll(ctx as never);
    layer.setMode('eyedropper');
    handler.activate(vi.fn(), cancelled);
    expect(cancelled).not.toHaveBeenCalled();
    // Observe the Escape dispatch after activation has reset its prior session.
    const escaped = vi.spyOn(handler, 'onEscape');
    const cancelledMethod = vi.spyOn(handler, 'cancel');

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
    );

    expect(escaped).toHaveBeenCalledTimes(1);
    expect(cancelledMethod).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(ctx.activeTool()).toEqual({
      activeTool: 'shapes',
      activeSubTool: 'rect',
    });
  });

  it('finishes an active Hand pan at its latest viewport and resets the cursor', () => {
    let viewport = { x: 0, y: 0, scale: 1 };
    const cursor = { setTemporary: vi.fn(), resetTemporary: vi.fn() };
    const canvas = document.createElement('canvas');
    const handler = new NavigationHandler();
    handler.init({
      canvas,
      state: {
        getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'hand' }),
        getViewport: () => viewport,
        setViewport: (next: { x: number; y: number }) => {
          viewport = { ...viewport, ...next };
        },
      },
      getPlugin: (name: string) =>
        name === 'cursorManager' ? cursor : undefined,
      keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    } as any);

    const down = new PointerEvent('pointerdown', {
      button: 0,
      clientX: 10,
      clientY: 20,
    });
    expect(handler.canHandle(down, canvas)).toBe(true);
    handler.onPointerDown(down, canvas);
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 40, clientY: 60 }),
      canvas,
    );

    const resolution = handler.onEscape({
      canvas,
      pointerEvent: new PointerEvent('pointerup', { clientX: 40, clientY: 60 }),
    });

    expect(viewport).toMatchObject({ x: 30, y: 40 });
    expect(cursor.resetTemporary).toHaveBeenCalledTimes(1);
    expect(resolution).toEqual({ handled: true, releasePointer: true });
  });

  it.each(['pointerup', 'pointercancel', 'escape'] as const)(
    'hands off the camera appropriately on %s after panning',
    (terminal) => {
      let viewport = { x: 0, y: 0, scale: 2 };
      const acknowledge = vi.fn();
      const cancel = vi.fn();
      const canvas = document.createElement('canvas');
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 300, 150),
      );
      const handler = new NavigationHandler();
      handler.init({
        canvas,
        cameraGesturePreview: { acknowledge, cancel },
        state: {
          getViewport: () => viewport,
          setViewport: (next: Partial<typeof viewport>) => {
            viewport = { ...viewport, ...next };
          },
        },
        getPlugin: () => undefined,
        keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
      } as never);
      const sample = (type: string, clientX: number, timeStamp: number) =>
        ({
          type,
          clientX,
          clientY: 20,
          button: 0,
          timeStamp,
          isTrusted: true,
        }) as PointerEvent;
      try {
        handler.onPointerDown(sample('pointerdown', 10, 1), canvas);
        handler.onPointerMove(sample('pointermove', 40, 2), canvas);
        if (terminal === 'escape') {
          handler.onEscape({ canvas, pointerEvent: sample('pointerup', 55, 3) });
        } else {
          handler.onPointerUp(sample(terminal, 55, 3), canvas);
        }

        if (terminal === 'pointerup') {
          expect(acknowledge).toHaveBeenLastCalledWith(
            expect.objectContaining({
              kind: 'drag',
              timeMs: performance.timeOrigin + 3,
              dragButton: null,
              camera: [
                22.5,
                0,
                2,
                canvas.width,
                canvas.height,
                window.devicePixelRatio || 1,
              ],
            }),
          );
          expect(viewport.x).toBe(45);
          expect(cancel).not.toHaveBeenCalled();
        } else {
          expect(viewport.x).toBe(30);
          expect(acknowledge).toHaveBeenCalledTimes(2);
          expect(cancel).toHaveBeenCalledTimes(1);
        }
      } finally {
        handler.destroy();
      }
    },
  );
});

/**
 * A gesture draws things that exist nowhere but on the gesture — the marquee
 * band, a creation preview, the guides a snap puts down. Nothing in the
 * document changes when they move, so nothing announces them, and the frame
 * that draws them has to be asked for.
 *
 * The layer asks, once, for every gesture. That is deliberately not each
 * gesture's job: an interaction written next year would have to remember, and
 * the one that forgot would look exactly like this bug — a band the user is
 * dragging that stays invisible until something unrelated wakes the loop.
 */
describe('gesture frames', () => {
  it('asks for a frame for every event a live gesture consumes', () => {
    const ctx = context();
    const layer = createLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(ctx as never);

    const before = ctx.renderRequests();
    layer.route(pointer('pointerdown', 1, 1), ctx.canvas);
    layer.route(pointer('pointermove', 1, 1), ctx.canvas);
    layer.route(pointer('pointermove', 1, 1), ctx.canvas);
    layer.route(pointer('pointerup', 1, 0), ctx.canvas);

    // Down, two moves, and the release that takes the chrome away again.
    expect(ctx.renderRequests() - before).toBe(4);
  });

  it('asks for nothing while no gesture is latched', () => {
    const ctx = context();
    const layer = createLayer();
    // Claims nothing, so a pointerdown latches no handler and a move is
    // ordinary hover — whose own changes travel through the state store.
    layer.register(new MockHandler(10, false));
    layer.initAll(ctx as never);

    const before = ctx.renderRequests();
    layer.route(pointer('pointerdown', 1, 1), ctx.canvas);
    layer.route(pointer('pointermove', 1, 0), ctx.canvas);
    layer.route(pointer('pointermove', 1, 0), ctx.canvas);

    expect(ctx.renderRequests() - before).toBe(0);
  });
});

describe('InteractionLayer scoped costs', () => {
  it('excludes unrelated work and closes the scope when a handler throws', () => {
    const layer = createLayer();
    class CountingHandler extends MockHandler {
      fail = true;
      override onPointerDown(): void {
        noteInteractionOp('hitTestGrab');
        if (this.fail) throw new Error('handler failed');
      }
    }
    const handler = new CountingHandler(10, true);
    layer.register(handler);
    layer.initAll(context() as never);
    const canvas = document.createElement('canvas');
    setInteractionCostRecording(true);
    noteInteractionOp('effectiveSceneGraph');
    expect(() => layer.route(pointer('pointerdown', 1), canvas)).toThrow(
      'handler failed',
    );
    handler.fail = false;
    noteInteractionOp('resolveSceneTarget');
    layer.route(pointer('pointerdown', 1), canvas);
    expect(drainInteractionEventCosts()).toEqual([
      expect.objectContaining({ type: 'pointerdown', ops: { hitTestGrab: 1 } }),
    ]);
  });
});

it('routes viewer Hand pan and wheel zoom through the actual navigation handler', () => {
  const ctx = context({
    activeTool: { activeTool: 'move', activeSubTool: 'hand' },
  });
  let viewport = { x: 0, y: 0, scale: 1 };
  const layer = createLayer();
  layer.register(new NavigationHandler());
  layer.initAll({
    ...ctx,
    keyboard: { ...ctx.keyboard, onKeyup: () => () => undefined },
    state: {
      ...ctx.state,
      isEditable: () => false,
      getViewport: () => viewport,
      setViewport: (next: Partial<typeof viewport>) => {
        viewport = { ...viewport, ...next };
      },
    },
  } as never);
  layer.route(
    new PointerEvent('pointerdown', {
      pointerId: 1,
      button: 0,
      buttons: 1,
      clientX: 10,
      clientY: 20,
    }),
    ctx.canvas,
  );
  layer.route(
    new PointerEvent('pointermove', {
      pointerId: 1,
      buttons: 1,
      clientX: 40,
      clientY: 60,
    }),
    ctx.canvas,
  );
  layer.route(
    new PointerEvent('pointerup', {
      pointerId: 1,
      button: 0,
      clientX: 40,
      clientY: 60,
    }),
    ctx.canvas,
  );
  expect(viewport).toMatchObject({ x: 30, y: 40 });
  ctx.canvas.dispatchEvent(
    new WheelEvent('wheel', { deltaY: -10, ctrlKey: true }),
  );
  expect(viewport.scale).toBeGreaterThan(1);
});

class ClickActionHandler extends MockHandler {
  downs: PointerEvent[] = [];
  constructor(private readonly action: CanvasClickAction) {
    super(10, true);
  }
  clickAction() {
    return this.action;
  }
  override onPointerDown(event: PointerEvent): void {
    this.downs.push(event);
    super.onPointerDown();
  }
}

function dismissalPress(pointerId = 41) {
  const event = new PointerEvent('pointerdown', {
    pointerId,
    clientX: 20,
    clientY: 30,
    buttons: 1,
  });
  markInputDismissal(event);
  return event;
}

it('ignores only a creation click on an input-dismissal press and accepts the next ordinary click', () => {
  const layer = createLayer();
  const handler = new ClickActionHandler('create-element');
  const ctx = context();
  layer.register(handler);
  layer.initAll(ctx as any);
  const down = dismissalPress();
  layer.route(down, ctx.canvas);
  layer.route(
    new PointerEvent('pointerup', {
      pointerId: down.pointerId,
      clientX: 20,
      clientY: 30,
    }),
    ctx.canvas,
  );
  expect(handler.downs).toEqual([]);
  expect(handler.ups).toEqual([]);
  layer.route(pointer('pointerdown', 42, 1), ctx.canvas);
  layer.route(pointer('pointerup', 42), ctx.canvas);
  expect(handler.downs).toHaveLength(1);
  expect(handler.ups).toEqual([42]);
});

it.each(['select-element', 'edit-element'] as const)(
  'does not defer a %s click when dismissing an input',
  (action) => {
    const layer = createLayer();
    const handler = new ClickActionHandler(action);
    const ctx = context();
    layer.register(handler);
    layer.initAll(ctx as any);
    const down = dismissalPress();
    layer.route(down, ctx.canvas);
    expect(handler.downs).toEqual([down]);
    layer.route(pointer('pointerup', down.pointerId), ctx.canvas);
    expect(handler.ups).toEqual([down.pointerId]);
  },
);

it('starts creation from the original press on the first real drag movement', () => {
  const layer = createLayer();
  const handler = new ClickActionHandler('create-element');
  const ctx = context();
  layer.register(handler);
  layer.initAll(ctx as any);
  const down = dismissalPress();
  layer.route(down, ctx.canvas);
  layer.route(
    new PointerEvent('pointermove', {
      pointerId: down.pointerId,
      clientX: 22,
      clientY: 30,
      buttons: 1,
    }),
    ctx.canvas,
  );
  expect(handler.downs).toEqual([]);
  layer.route(
    new PointerEvent('pointermove', {
      pointerId: down.pointerId,
      clientX: 40,
      clientY: 50,
      buttons: 1,
    }),
    ctx.canvas,
  );
  expect(handler.downs).toEqual([down]);
  expect(handler.moves).toEqual([down.pointerId]);
  layer.route(pointer('pointerup', down.pointerId), ctx.canvas);
  expect(handler.ups).toEqual([down.pointerId]);
});

it.each([
  'pointercancel',
  'lostpointercapture',
  'window-blur',
  'context-changed',
] as const)(
  'retires a deferred dismissal press on %s without a later accidental creation',
  (reason) => {
    const layer = createLayer();
    const handler = new ClickActionHandler('create-element');
    const ctx = context();
    layer.register(handler);
    layer.initAll(ctx as any);
    const press = dismissalPress();
    layer.route(press, ctx.canvas);
    if (reason === 'window-blur') window.dispatchEvent(new Event('blur'));
    else if (reason === 'context-changed') ctx.swapPage();
    else
      layer.route(
        new PointerEvent(reason, { pointerId: press.pointerId, buttons: 1 }),
        ctx.canvas,
      );
    layer.route(pointer('pointerup', press.pointerId), ctx.canvas);
    expect(handler.downs).toEqual([]);
    expect(handler.ups).toEqual([]);
    layer.route(pointer('pointerdown', 51, 1), ctx.canvas);
    layer.route(pointer('pointerup', 51), ctx.canvas);
    expect(handler.downs).toHaveLength(1);
    expect(handler.ups).toEqual([51]);
  },
);

it.each(['tool', 'viewport'] as const)(
  'retires an unstarted dismissal press when the %s changes',
  (changed) => {
    const layer = createLayer();
    const handler = new ClickActionHandler('create-element');
    const ctx = context();
    layer.register(handler);
    layer.initAll(ctx as any);
    const press = dismissalPress();
    layer.route(press, ctx.canvas);
    if (changed === 'tool') ctx.state.setActiveSubTool('shapes', 'ellipse');
    else vi.spyOn(ctx.state, 'getViewport').mockReturnValue({ scale: 2 });
    layer.route(
      new PointerEvent('pointermove', {
        pointerId: press.pointerId,
        clientX: 80,
        clientY: 90,
        buttons: 1,
      }),
      ctx.canvas,
    );
    layer.route(pointer('pointerup', press.pointerId), ctx.canvas);
    expect(handler.downs).toEqual([]);
    expect(handler.ups).toEqual([]);
  },
);
