import { afterEach, describe, expect, it } from 'vitest';
import { installJsdomStubs } from '../src/env/jsdomSetup';

let surface: ReturnType<typeof installJsdomStubs> | null = null;
afterEach(() => {
  surface?.restore();
  surface = null;
});

describe('installJsdomStubs', () => {
  it('applies the stubs, then restore() reverts every piece of global state to what it was before install', () => {
    const originalDpr = window.devicePixelRatio;
    const originalRO = (globalThis as Record<string, unknown>).ResizeObserver;
    const bodyChildrenBefore = document.body.children.length;

    surface = installJsdomStubs({ width: 800, height: 600, dpr: 2 });

    // Stubs took effect.
    expect(window.devicePixelRatio).toBe(2);
    expect((globalThis as Record<string, unknown>).ResizeObserver).not.toBe(
      originalRO,
    );
    expect(surface.canvas.width).toBe(1600);
    expect(surface.canvas.height).toBe(1200);
    expect(surface.container.clientWidth).toBe(800);
    expect(surface.container.clientHeight).toBe(600);
    expect(surface.canvas.getBoundingClientRect().width).toBe(800);
    expect(() => surface!.canvas.setPointerCapture(1)).not.toThrow();
    expect(() => surface!.canvas.releasePointerCapture(1)).not.toThrow();
    expect(surface.canvas.hasPointerCapture(1)).toBe(false);
    expect(document.body.contains(surface.container)).toBe(true);
    // A real ResizeObserver constructed against the stub must not throw —
    // this is the guard `canvasDensityWatcher` needs to survive init.
    expect(() =>
      new ResizeObserver(() => {}).observe(surface!.canvas),
    ).not.toThrow();

    surface.restore();
    surface = null;

    // Every piece of touched global state is back to its pre-install value.
    expect(window.devicePixelRatio).toBe(originalDpr);
    expect((globalThis as Record<string, unknown>).ResizeObserver).toBe(
      originalRO,
    );
    expect(document.body.children.length).toBe(bodyChildrenBefore);
  });

  it('does not leak dpr from one install/restore cycle into the next', () => {
    const originalDpr = window.devicePixelRatio;

    const first = installJsdomStubs({ width: 800, height: 600, dpr: 2 });
    expect(window.devicePixelRatio).toBe(2);
    first.restore();
    expect(window.devicePixelRatio).toBe(originalDpr);

    // A DIFFERENT dpr on the second cycle — if restore() had hard-coded a
    // "put it back to 1" default, or had failed to snapshot the descriptor
    // at all, this is the case that would catch it.
    const second = installJsdomStubs({ width: 800, height: 600, dpr: 3 });
    expect(window.devicePixelRatio).toBe(3);
    second.restore();
    expect(window.devicePixelRatio).toBe(originalDpr);
  });
});
