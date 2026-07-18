import { describe, it, expect, vi } from 'vitest';
import { InteractionLayer, BaseInputHandler } from '../../src/interactions/InteractionLayer';

class MockHandler extends BaseInputHandler {
  readonly name = 'mock';
  readonly priority;
  handleCalled = false;
  moves: number[] = [];
  ups: number[] = [];
  cancellations: string[] = [];
  active = false;

  constructor(priority: number, private shouldHandle: boolean) {
    super();
    this.priority = priority;
  }

  canHandle(): boolean { return this.shouldHandle; }
  onPointerDown(): void { this.handleCalled = true; this.active = true; }
  onPointerMove(event: PointerEvent): void { this.moves.push(event.pointerId); }
  onPointerUp(event: PointerEvent): void { this.ups.push(event.pointerId); this.active = false; }
  onCancel(reason: string): void { this.cancellations.push(reason); this.active = false; }
  isInteractionActive(): boolean { return this.active; }
}

class DefaultCancelHandler extends BaseInputHandler {
  readonly name = 'default-cancel';
  readonly priority = 10;
  terminalEvents: string[] = [];
  canHandle(): boolean { return true; }
  onPointerDown(): void {}
  onPointerMove(): void {}
  onPointerUp(event: PointerEvent): void { this.terminalEvents.push(event.type); }
}

function context() {
  const canvas = document.createElement('canvas');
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
        return () => { listener = undefined; };
      }),
    },
    swapPage: () => {
      pageId = 'page-b';
      graph = {};
      listener?.();
    },
  };
}

function pointer(type: string, pointerId: number): PointerEvent {
  return new PointerEvent(type, { pointerId });
}

describe('InteractionLayer', () => {
  it('routes to highest priority handler that canHandle', () => {
    const layer = new InteractionLayer();
    const low = new MockHandler(10, true);
    const high = new MockHandler(100, true);
    layer.register(low);
    layer.register(high);
    layer.initAll(context() as any);

    layer.route(new PointerEvent('pointerdown'), document.createElement('canvas'));
    expect(high.handleCalled).toBe(true);
    expect(low.handleCalled).toBe(false);
  });

  it('skips handlers that cannot handle', () => {
    const layer = new InteractionLayer();
    const skip = new MockHandler(100, false);
    const handle = new MockHandler(10, true);
    layer.register(skip);
    layer.register(handle);
    layer.initAll(context() as any);

    layer.route(new PointerEvent('pointerdown'), document.createElement('canvas'));
    expect(skip.handleCalled).toBe(false);
    expect(handle.handleCalled).toBe(true);
  });

  it('owns one pointer stream and rejects events from foreign pointers', () => {
    const layer = new InteractionLayer();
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

  it.each(['pointercancel', 'lostpointercapture'])('%s cancels without pointer-up commit', (type) => {
    const layer = new InteractionLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(context() as any);
    const canvas = document.createElement('canvas');

    layer.route(pointer('pointerdown', 3), canvas);
    layer.route(pointer(type, 3), canvas);

    expect(handler.cancellations).toEqual([type === 'pointercancel' ? 'pointer-cancel' : 'lost-capture']);
    expect(handler.ups).toEqual([]);
  });

  it('cancels an interaction immediately when the active page changes', () => {
    const ctx = context();
    const layer = new InteractionLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 2), ctx.canvas);
    ctx.swapPage();

    expect(handler.cancellations).toEqual(['context-changed']);
  });

  it('normalizes context teardown to pointercancel for handlers using the base contract', () => {
    const ctx = context();
    const layer = new InteractionLayer();
    const handler = new DefaultCancelHandler();
    layer.register(handler);
    layer.initAll(ctx as any);

    layer.route(pointer('pointerdown', 9), ctx.canvas);
    ctx.swapPage();

    expect(handler.terminalEvents).toEqual(['pointercancel']);
  });

  it('destroy cancels before plugin teardown and never converts teardown into pointer-up', () => {
    const layer = new InteractionLayer();
    const handler = new MockHandler(10, true);
    layer.register(handler);
    const ctx = context();
    layer.initAll(ctx as any);
    layer.route(pointer('pointerdown', 1), ctx.canvas);

    layer.destroy();

    expect(handler.cancellations).toEqual(['destroy']);
    expect(handler.ups).toEqual([]);
  });

  it('declares canvas pointer ownership before any gesture starts', () => {
    const layer = new InteractionLayer();
    const ctx = context();
    layer.initAll(ctx as any);

    expect(ctx.canvas.style.touchAction).toBe('none');
  });
});
