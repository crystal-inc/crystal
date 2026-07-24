import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  InteractionLayer,
  BaseInputHandler,
} from '../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';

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

function context() {
  const canvas = document.createElement('canvas');
  const interactionTasks = new InteractionTaskScope();
  let pageId = 'page-a';
  let graph = {};
  let listener: (() => void) | undefined;
  return {
    canvas,
    state: {
      getActivePageId: () => pageId,
      getGraph: () => graph,
      subscribe: vi.fn((next: () => void) => {
        listener = next;
        return () => {
          listener = undefined;
        };
      }),
    },
    interactionTasks,
    swapPage: () => {
      pageId = 'page-b';
      graph = {};
      listener?.();
    },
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
});
