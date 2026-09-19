export interface JsdomSurface {
  canvas: HTMLCanvasElement;
  container: HTMLDivElement;
  restore: () => void;
}

/**
 * ResizeObserver is absent in jsdom and `canvasDensityWatcher` constructs one
 * UNGUARDED, so engine init throws without this. Pointer-capture methods are
 * absent and the interaction layer calls them. getBoundingClientRect returns
 * zeros, which would make every screen→world conversion wrong.
 *
 * `window.localStorage` is NOT installed here: zustand's `persist` resolves its
 * storage once, when the store module is first imported, so a per-boot stub
 * would arrive too late for the product's theme store. `src/env/setupEnv.ts`
 * owns it, as a vitest `setupFiles` entry that runs before the product loads.
 *
 * Known fidelity gap, not fixed here: `canvas.getContext('2d')` returns
 * `null` under jsdom, so the engine's chrome label measurer falls back to
 * zero width. The measurer is not injectable from outside the engine, so
 * label-related counters produced by a harness run through this stub are not
 * faithful — do not read them as such.
 */
export function installJsdomStubs(opts: {
  width: number; height: number; dpr: number;
}): JsdomSurface {
  const realRO = (globalThis as Record<string, unknown>).ResizeObserver;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };

  const originalDprDescriptor = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { value: opts.dpr, configurable: true });

  const canvas = document.createElement('canvas');
  canvas.width = opts.width * opts.dpr;
  canvas.height = opts.height * opts.dpr;
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  canvas.hasPointerCapture = () => false;
  canvas.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, right: opts.width, bottom: opts.height,
       width: opts.width, height: opts.height, toJSON: () => ({}) }) as DOMRect;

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
        Object.defineProperty(window, 'devicePixelRatio', originalDprDescriptor);
      } else {
        delete (window as unknown as Record<string, unknown>).devicePixelRatio;
      }
    },
  };
}
