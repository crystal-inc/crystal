import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installCanvasDensityWatcher } from '../../src/render-core/canvasDensityWatcher';

class FakeResizeObserver {
  static last: FakeResizeObserver | null = null;
  disconnected = false;

  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.last = this;
  }

  observe(): void {}

  disconnect(): void {
    this.disconnected = true;
  }

  fire(): void {
    if (!this.disconnected) this.callback([], this as unknown as ResizeObserver);
  }
}

describe('installCanvasDensityWatcher window resize', () => {
  let frame: FrameRequestCallback | null;
  let fakeWindow: Window;
  const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    frame = callback;
    return 17;
  });
  const cancelAnimationFrame = vi.fn();

  beforeEach(() => {
    frame = null;
    FakeResizeObserver.last = null;
    requestAnimationFrame.mockClear();
    cancelAnimationFrame.mockClear();
    fakeWindow = Object.assign(new EventTarget(), {
      devicePixelRatio: 2,
      requestAnimationFrame,
      cancelAnimationFrame,
    }) as unknown as Window;
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('coalesces window resize events to one apply per animation frame', () => {
    const apply = vi.fn();
    installCanvasDensityWatcher(document.createElement('div'), apply);

    fakeWindow.dispatchEvent(new Event('resize'));
    fakeWindow.dispatchEvent(new Event('resize'));

    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    frame?.(0);
    expect(apply).toHaveBeenCalledOnce();
  });

  it('lets ResizeObserver supersede a pending window frame', () => {
    const apply = vi.fn();
    installCanvasDensityWatcher(document.createElement('div'), apply);
    fakeWindow.dispatchEvent(new Event('resize'));

    FakeResizeObserver.last?.fire();

    expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
    expect(apply).toHaveBeenCalledOnce();
    frame?.(0);
    expect(apply).toHaveBeenCalledOnce();
  });

  it('removes the listener and cancels pending work on destroy', () => {
    const apply = vi.fn();
    const watcher = installCanvasDensityWatcher(document.createElement('div'), apply);
    fakeWindow.dispatchEvent(new Event('resize'));

    watcher.destroy();

    expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
    frame?.(0);
    fakeWindow.dispatchEvent(new Event('resize'));
    expect(apply).not.toHaveBeenCalled();
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
  });
});
