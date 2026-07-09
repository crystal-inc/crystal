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
    setCanvasRect(x, y, w, h, dpr) {
      calls.push([x, y, w, h, dpr]);
    },
  };
}

describe('wireCanvasRect', () => {
  beforeEach(() => {
    FakeResizeObserver.last = null;
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('window', { devicePixelRatio: 2 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('pushes the canvas CSS rect + dpr once immediately at mount', () => {
    const host = makeHost();
    const canvas = fakeCanvas({ x: 10, y: 20, width: 300, height: 400 });
    wireCanvasRect(host, canvas);
    expect(host.calls).toEqual([[10, 20, 300, 400, 2]]);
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
    expect(host.calls[2]).toEqual([5, 6, 7, 8, 2]);
  });

  it('falls back to dpr 1 when devicePixelRatio is absent', () => {
    vi.stubGlobal('window', {});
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
    observer.fire();
    expect(host.calls).toHaveLength(1); // no further pushes after dispose
  });
});
