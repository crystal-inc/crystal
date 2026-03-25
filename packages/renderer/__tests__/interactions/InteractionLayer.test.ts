import { describe, it, expect } from 'vitest';
import { InteractionLayer, BaseInputHandler } from '../../src/interactions/InteractionLayer';

class MockHandler extends BaseInputHandler {
  readonly name = 'mock';
  readonly priority;
  handleCalled = false;

  constructor(priority: number, private shouldHandle: boolean) {
    super();
    this.priority = priority;
  }

  canHandle(): boolean { return this.shouldHandle; }
  onPointerDown(): void { this.handleCalled = true; }
  onPointerMove(): void {}
  onPointerUp(): void {}
}

describe('InteractionLayer', () => {
  it('routes to highest priority handler that canHandle', () => {
    const layer = new InteractionLayer();
    const low = new MockHandler(10, true);
    const high = new MockHandler(100, true);
    layer.register(low);
    layer.register(high);
    layer.initAll({} as any);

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
    layer.initAll({} as any);

    layer.route(new PointerEvent('pointerdown'), document.createElement('canvas'));
    expect(skip.handleCalled).toBe(false);
    expect(handle.handleCalled).toBe(true);
  });
});
