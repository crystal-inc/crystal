import { beforeEach, describe, expect, it, vi } from 'vitest';

let canvasBackendStatus: typeof import('@/features/editor/core/engine/canvasBackendStatus')['canvasBackendStatus'];

describe('canvasBackendStatus', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ canvasBackendStatus } = await import('@/features/editor/core/engine/canvasBackendStatus'));
  });

  it('starts in loading state', () => {
    expect(canvasBackendStatus.get()).toBe('loading');
  });

  it('publishes backend changes to subscribers', () => {
    const subscriber = vi.fn();
    canvasBackendStatus.subscribe(subscriber);

    canvasBackendStatus.set('render-core-native');
    expect(canvasBackendStatus.get()).toBe('render-core-native');
    canvasBackendStatus.set('render-core');
    expect(canvasBackendStatus.get()).toBe('render-core');
    canvasBackendStatus.set('pixi');

    expect(canvasBackendStatus.get()).toBe('pixi');
    expect(subscriber).toHaveBeenCalledTimes(3);
  });

  it('does not republish an unchanged state', () => {
    const subscriber = vi.fn();
    canvasBackendStatus.subscribe(subscriber);

    canvasBackendStatus.set('render-core');
    canvasBackendStatus.set('render-core');

    expect(subscriber).toHaveBeenCalledTimes(1);
  });

  it('stops publishing after unsubscribe', () => {
    const subscriber = vi.fn();
    const unsubscribe = canvasBackendStatus.subscribe(subscriber);
    unsubscribe();

    canvasBackendStatus.set('pixi');

    expect(subscriber).not.toHaveBeenCalled();
  });
});
