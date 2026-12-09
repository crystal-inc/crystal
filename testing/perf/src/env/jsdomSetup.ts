export interface JsdomSurface {
  canvas: HTMLCanvasElement;
  container: HTMLDivElement;
  restore: () => void;
}

/**
 * ResizeObserver is absent in jsdom and `canvasDensityWatcher` constructs one UNGUARDED, so
 * engine init throws without this. Pointer-capture methods are absent; `getBoundingClientRect`
 * returns zeros, which would make every screen->world conversion wrong.
 *
 * `window.localStorage` is NOT installed here — `src/env/setupEnv.ts` owns it as a vitest
 * `setupFiles` entry, since zustand's `persist` resolves storage once at import time, too
 * early for a per-boot stub.
 *
 * Known fidelity gap: `canvas.getContext('2d')` returns `null` under jsdom, so the chrome
 * label measurer falls back to zero width — label-related counters from this stub are not
 * faithful.
 */
export function installJsdomStubs(opts: {
  width: number;
  height: number;
  dpr: number;
}): JsdomSurface {
  const realRO = (globalThis as Record<string, unknown>).ResizeObserver;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };

  const originalDprDescriptor = Object.getOwnPropertyDescriptor(
    window,
    'devicePixelRatio',
  );
  Object.defineProperty(window, 'devicePixelRatio', {
    value: opts.dpr,
    configurable: true,
  });

  const canvas = document.createElement('canvas');
  canvas.width = opts.width * opts.dpr;
  canvas.height = opts.height * opts.dpr;
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  canvas.hasPointerCapture = () => false;
  canvas.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: opts.width,
      bottom: opts.height,
      width: opts.width,
      height: opts.height,
      toJSON: () => ({}),
    }) as DOMRect;

  const container = document.createElement('div');
  Object.defineProperties(container, {
    clientWidth: { value: opts.width, configurable: true },
    clientHeight: { value: opts.height, configurable: true },
  });
  container.appendChild(canvas);
  document.body.appendChild(container);

  return {
    canvas,
    container,
    restore(): void {
      container.remove();
      (globalThis as Record<string, unknown>).ResizeObserver = realRO;
      if (originalDprDescriptor) {
        Object.defineProperty(
          window,
          'devicePixelRatio',
          originalDprDescriptor,
        );
      } else {
        delete (window as unknown as Record<string, unknown>).devicePixelRatio;
      }
    },
  };
}
