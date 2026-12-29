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
    if (!this.disconnected)
      this.callback([], this as unknown as ResizeObserver);
  }
}

describe('installCanvasDensityWatcher window resize', () => {
  let frame: FrameRequestCallback | null;
  let fakeWindow: Window;
  let nextFrameId: number;
  const requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    frame = callback;
    return nextFrameId++;
  });
  const cancelAnimationFrame = vi.fn();

  beforeEach(() => {
    frame = null;
    nextFrameId = 17;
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

  it('observes changes in device coverage even at a constant CSS width', () => {
    vi.stubGlobal(
      'ResizeObserverEntry',
      class {
        get devicePixelContentBoxSize() {
          return [];
        }
      },
    );
    let fire: ResizeObserverCallback | undefined;
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        disconnect = vi.fn();
        constructor(callback: ResizeObserverCallback) {
          fire = callback;
        }
      },
    );
    const apply = vi.fn();
    const box = document.createElement('div');
    const watcher = installCanvasDensityWatcher(
      box,
      apply,
      'device-pixel-content-box',
    );
    expect(observe).toHaveBeenCalledWith(box, {
      box: 'device-pixel-content-box',
    });
    for (const width of [800, 801]) {
      const size = { inlineSize: width, blockSize: 600 };
      const entry = {
        devicePixelContentBoxSize: [size],
        target: box,
      } as unknown as ResizeObserverEntry;
      fire?.([entry], {} as ResizeObserver);
      expect(apply).toHaveBeenLastCalledWith(size);
    }
    fakeWindow.dispatchEvent(new Event('resize'));
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    watcher.destroy();
  });

  it('coalesces window resize, gives the observer precedence and tears down pending work', () => {
    const apply = vi.fn();
    const watcher = installCanvasDensityWatcher(
      document.createElement('div'),
      apply,
    );

    fakeWindow.dispatchEvent(new Event('resize'));
    fakeWindow.dispatchEvent(new Event('resize'));
    expect(requestAnimationFrame).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    frame?.(0);
    expect(apply).toHaveBeenCalledOnce();

    fakeWindow.dispatchEvent(new Event('resize'));
    expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
    const superseded = frame;
    expect(superseded).not.toBeNull();
    FakeResizeObserver.last?.fire();
    expect(cancelAnimationFrame).toHaveBeenCalledExactlyOnceWith(18);
    expect(apply).toHaveBeenCalledTimes(2);
    superseded?.(0);
    expect(apply).toHaveBeenCalledTimes(2);

    fakeWindow.dispatchEvent(new Event('resize'));
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
    const pending = frame;
    expect(pending).not.toBeNull();
    watcher.destroy();
    expect(FakeResizeObserver.last?.disconnected).toBe(true);
    expect(cancelAnimationFrame.mock.calls).toEqual([[18], [19]]);
    pending?.(0);
    fakeWindow.dispatchEvent(new Event('resize'));
    expect(apply).toHaveBeenCalledTimes(2);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
  });
});
