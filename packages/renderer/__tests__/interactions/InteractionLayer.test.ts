import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  InteractionLayer,
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from '../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { EyedropperHandler } from '../../src/interactions/EyedropperHandler';
import { NavigationHandler } from '../../src/interactions/handlers/NavigationHandler';

const layers: InteractionLayer[] = [];

function createLayer(): InteractionLayer {
  const layer = new InteractionLayer();
  layers.push(layer);
  return layer;
}

afterEach(() => {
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
  onPointerDown(): void {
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
  selectedIds?: string[];
};

function context(options: ContextOptions = {}) {
  const canvas = document.createElement('canvas');
  const interactionTasks = new InteractionTaskScope();
  let pageId = 'page-a';
  let graph = {};
  let listener: (() => void) | undefined;
  let keydownListener: ((event: KeyboardEvent) => void) | undefined;
  let activeTool = options.activeTool ?? {
    activeTool: 'move',
    activeSubTool: 'move',
  };
  let editingNodeId = options.editingNodeId ?? null;
  let editingPathId = options.editingPathId ?? null;
  const selectedIds = new Set(options.selectedIds ?? []);
  let clearSelectionCalls = 0;
  let exitEditingCalls = 0;

  const pressEscape = (
    {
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
    } = {},
  ): KeyboardEvent => {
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
      getSelection: () => ({
        selectedIds,
        hoveredId: null,
        dropTargetFrameId: null,
      }),
      clearSelection: () => {
        clearSelectionCalls += 1;
        selectedIds.clear();
      },
      subscribe: vi.fn((next: () => void) => {
        listener = next;
        return () => {
          listener = undefined;
        };
      }),
    },
    interactionTasks,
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
    swapPage: () => {
      pageId = 'page-b';
      graph = {};
      listener?.();
    },
    pressEscape,
    activeTool: () => activeTool,
    selectedIds: () => [...selectedIds],
    editingPathId: () => editingPathId,
    exitEditingCalls: () => exitEditingCalls,
    clearSelectionCalls: () => clearSelectionCalls,
  };
}

function pointer(type: string, pointerId: number, buttons = 0): PointerEvent {
  return new PointerEvent(type, { pointerId, buttons });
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
    expect(ctx.activeTool()).toEqual({ activeTool: 'move', activeSubTool: 'move' });
    expect(ctx.selectedIds()).toEqual(['shape-1']);

    ctx.pressEscape();
    expect(ctx.selectedIds()).toEqual([]);
  });

  it('ignores repeated Escape keydown events', () => {
    const ctx = context({ activeTool: { activeTool: 'move', activeSubTool: 'hand' } });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape({ repeat: true });

    expect(ctx.activeTool()).toEqual({ activeTool: 'move', activeSubTool: 'hand' });
  });

  it.each([
    ['Alt', { altKey: true }],
    ['Control', { ctrlKey: true }],
    ['Meta', { metaKey: true }],
    ['Shift', { shiftKey: true }],
  ] as const)('handles Escape while %s remains held', (_modifier, keys) => {
    const ctx = context();
    const handler = new EscapeHandler({ releasePointer: true });
    const layer = createLayer();
    layer.register(handler);
    layer.initAll(ctx as never);
    layer.route(pointer('pointerdown', 1, 1), ctx.canvas);

    ctx.pressEscape(keys);

    expect(handler.escapedPointerEvents).toHaveLength(1);
  });

  it('leaves editable DOM targets to their local UI', () => {
    const ctx = context({ activeTool: { activeTool: 'shapes', activeSubTool: 'rect' } });
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape({ target: document.createElement('input') });

    expect(ctx.activeTool()).toEqual({ activeTool: 'shapes', activeSubTool: 'rect' });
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
    expect(ctx.activeTool()).toEqual({ activeTool: 'shapes', activeSubTool: 'rect' });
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
    expect(ctx.activeTool()).toEqual({ activeTool: 'shapes', activeSubTool: 'rect' });
  });

  it('does nothing when idle move is already active without a selection', () => {
    const ctx = context();
    const layer = createLayer();
    layer.initAll(ctx as never);

    ctx.pressEscape();

    expect(ctx.activeTool()).toEqual({ activeTool: 'move', activeSubTool: 'move' });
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

  it('consumes Escape while active finalization is pending and ignores late pointerup', async () => {
    const pending = deferred<void>();
    const handler = new EscapeHandler({ releasePointer: true, task: pending.promise });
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

    pending.resolve();
    await pending.promise;
    await Promise.resolve();
    ctx.pressEscape();

    expect(ctx.selectedIds()).toEqual([]);
  });

  it('dispatches Escape once to an activated Eyedropper without a pointer gesture', () => {
    const ctx = context({ activeTool: { activeTool: 'shapes', activeSubTool: 'rect' } });
    ctx.keyboard.onKeydown = (listener) => {
      document.addEventListener('keydown', listener);
      return () => document.removeEventListener('keydown', listener);
    };
    Object.assign(ctx.state, { setCursor: vi.fn() });

    const handler = new EyedropperHandler(() => null);
    const escaped = vi.spyOn(handler, 'onEscape');
    const cancelledMethod = vi.spyOn(handler, 'cancel');
    const cancelled = vi.fn();
    const layer = createLayer();
    layer.register(handler);
    layer.initAll(ctx as never);
    layer.setMode('eyedropper');
    handler.activate(vi.fn(), cancelled);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));

    expect(escaped).toHaveBeenCalledTimes(1);
    expect(cancelledMethod).toHaveBeenCalledTimes(1);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(ctx.activeTool()).toEqual({ activeTool: 'shapes', activeSubTool: 'rect' });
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
      getPlugin: (name: string) => name === 'cursorManager' ? cursor : undefined,
      keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    } as any);

    const down = new PointerEvent('pointerdown', { button: 0, clientX: 10, clientY: 20 });
    expect(handler.canHandle(down, canvas)).toBe(true);
    handler.onPointerDown(down, canvas);
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 40, clientY: 60 }), canvas);

    const resolution = handler.onEscape({
      canvas,
      pointerEvent: new PointerEvent('pointerup', { clientX: 40, clientY: 60 }),
    });

    expect(viewport).toMatchObject({ x: 30, y: 40 });
    expect(cursor.resetTemporary).toHaveBeenCalledTimes(1);
    expect(resolution).toEqual({ releasePointer: true });
  });
});
