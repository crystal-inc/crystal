import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wireCanvasRect } from '@/features/editor/core/engine/hosts/wireCanvasRect';
import type { TauriRenderCoreHostExtras } from '@/features/editor/core/engine/hosts/tauriRenderCoreHost';

/** A fake ResizeObserver that captures its callback so tests can trigger a layout change. */
class FakeResizeObserver {
  static last: FakeResizeObserver | null = null;
  readonly cb: ResizeObserverCallback;
  observed: unknown[] = [];
  disconnected = false;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    FakeResizeObserver.last = this;
  }
  observe(target: unknown): void {
    this.observed.push(target);
  }
  unobserve(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
  /** Simulate a layout change firing the observer callback (no-op once disconnected, like the real API). */
  fire(): void {
    if (this.disconnected) return;
    this.cb([], this as unknown as ResizeObserver);
  }
}

/** A canvas stub returning a fixed CSS-pixel bounding rect. */
function fakeCanvas(rect: { x: number; y: number; width: number; height: number }): HTMLElement {
  return {
    getBoundingClientRect: () => ({ ...rect, top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height, toJSON() {} }),
  } as unknown as HTMLElement;
}

function makeHost(): TauriRenderCoreHostExtras & { calls: number[][] } {
  const calls: number[][] = [];
  return {
    calls,
    setCanvasRect(x, y, w, h, dpr, viewportH) {
      calls.push([x, y, w, h, dpr, viewportH]);
    },
  };
}

/** A fake MediaQueryList capturing its change listener so tests can fire a dpr change. */
class FakeMediaQueryList {
  static last: FakeMediaQueryList | null = null;
  listener: (() => void) | null = null;
  removed = false;
  constructor(public readonly media: string) {
    FakeMediaQueryList.last = this;
  }
  addEventListener(_type: string, cb: () => void): void {
    this.listener = cb;
  }
  removeEventListener(): void {
    this.removed = true;
    this.listener = null;
  }
  fire(): void {
    this.listener?.();
  }
}

function fakeWindow(overrides: Partial<Window> = {}): Window {
  return Object.assign(new EventTarget(), {
    devicePixelRatio: 2,
    innerHeight: 900,
    ...overrides,
  }) as unknown as Window;
}

describe('wireCanvasRect', () => {
  beforeEach(() => {
    FakeResizeObserver.last = null;
    FakeMediaQueryList.last = null;
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('window', fakeWindow());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pushes the canvas CSS rect + dpr once immediately at mount', () => {
    const host = makeHost();
    const canvas = fakeCanvas({ x: 10, y: 20, width: 300, height: 400 });
    wireCanvasRect(host, canvas);
    expect(host.calls).toEqual([[10, 20, 300, 400, 2, 900]]);
  });

  it('observes the canvas element', () => {
    const host = makeHost();
    const canvas = fakeCanvas({ x: 0, y: 0, width: 1, height: 1 });
    wireCanvasRect(host, canvas);
    expect(FakeResizeObserver.last?.observed).toEqual([canvas]);
  });

  it('re-pushes on every layout change', () => {
    const host = makeHost();
    const canvas = fakeCanvas({ x: 5, y: 6, width: 7, height: 8 });
    wireCanvasRect(host, canvas);
    FakeResizeObserver.last?.fire();
    FakeResizeObserver.last?.fire();
    expect(host.calls).toHaveLength(3); // 1 immediate + 2 layout changes
    expect(host.calls[2]).toEqual([5, 6, 7, 8, 2, 900]);
  });

  it('pushes the latest canvas rect immediately on window resize', () => {
    const host = makeHost();
    const rect = { x: 5, y: 6, width: 7, height: 8 };
    wireCanvasRect(host, fakeCanvas(rect));

    rect.width = 70;
    rect.height = 80;
    window.dispatchEvent(new Event('resize'));

    expect(host.calls.at(-1)).toEqual([5, 6, 70, 80, 2, 900]);
  });

  it('falls back to dpr 1 when devicePixelRatio is absent', () => {
    vi.stubGlobal('window', fakeWindow({ devicePixelRatio: 0 }));
    const host = makeHost();
    wireCanvasRect(host, fakeCanvas({ x: 0, y: 0, width: 2, height: 2 }));
    expect(host.calls[0]?.[4]).toBe(1);
  });

  it('disposes by disconnecting the observer and stops pushing', () => {
    const host = makeHost();
    const dispose = wireCanvasRect(host, fakeCanvas({ x: 0, y: 0, width: 1, height: 1 }));
    const observer = FakeResizeObserver.last!;
    dispose();
    expect(observer.disconnected).toBe(true);
    // dispose pushes exactly one final zero rect (hides the native layer)…
    expect(host.calls).toHaveLength(2);
    expect(host.calls[1]).toEqual([0, 0, 0, 0, 2, 0]);
    observer.fire();
    // …and nothing after it
    expect(host.calls).toHaveLength(2);
  });

  it('removes the window resize listener on dispose', () => {
    const host = makeHost();
    const dispose = wireCanvasRect(host, fakeCanvas({ x: 0, y: 0, width: 1, height: 1 }));
    dispose();
    expect(host.calls).toHaveLength(2);

    window.dispatchEvent(new Event('resize'));

    expect(host.calls).toHaveLength(2);
  });

  it('re-pushes on a dpr change via a matchMedia resolution query', () => {
    const matchMedia = vi.fn((media: string) => new FakeMediaQueryList(media) as unknown as MediaQueryList);
    vi.stubGlobal('window', fakeWindow({ matchMedia }));
    const host = makeHost();
    wireCanvasRect(host, fakeCanvas({ x: 1, y: 2, width: 3, height: 4 }));
    expect(host.calls).toHaveLength(1); // mount push
    expect(matchMedia).toHaveBeenCalledWith('(resolution: 2dppx)');
    FakeMediaQueryList.last?.fire(); // simulate a density change
    expect(host.calls).toHaveLength(2); // dpr change re-pushed
    expect(host.calls[1]).toEqual([1, 2, 3, 4, 2, 900]);
  });

  it('tears down the dpr watch on dispose', () => {
    const matchMedia = vi.fn((media: string) => new FakeMediaQueryList(media) as unknown as MediaQueryList);
    vi.stubGlobal('window', fakeWindow({ matchMedia }));
    const host = makeHost();
    const dispose = wireCanvasRect(host, fakeCanvas({ x: 0, y: 0, width: 1, height: 1 }));
    const mql = FakeMediaQueryList.last!;
    dispose();
    expect(mql.removed).toBe(true);
    // one final zero-rect push from dispose, then silence
    expect(host.calls).toHaveLength(2);
    expect(host.calls[1]).toEqual([0, 0, 0, 0, 2, 0]);
    mql.fire();
    expect(host.calls).toHaveLength(2);
  });
});
