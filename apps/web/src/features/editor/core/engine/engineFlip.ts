/**
 * THE FLIP FLAG (Task 9b.9 seam → wired into the production editor in 9e.1).
 *
 * Selects the live canvas renderer: the PixiJS `CanvasEngine` (default) or the
 * forked `RenderCoreCanvasEngine` (Skia/Rust/WASM via render-core). The env flag
 * `VITE_RENDER_CORE=1` is the DEFAULT source; a RUNTIME override (URL param /
 * localStorage) wins over it so the rollout/retire stages have an instant
 * kill-switch without a rebuild.
 *
 * Resolution precedence (first match wins):
 *   1. `?renderer=pixi` | `?renderer=render-core`  (URL param — convenience + kill-switch)
 *   2. `localStorage['renderer']` = same values     (sticky per-browser override)
 *   3. `VITE_RENDER_CORE === '1'`                    (build-time default)
 *   4. PixiJS                                        (the fallback default — OFF)
 */

export type CanvasBackend = 'pixi' | 'render-core';

/** localStorage key holding a sticky per-browser renderer override. */
export const RENDERER_OVERRIDE_STORAGE_KEY = 'renderer';

/** URL query param name holding a per-load renderer override. */
export const RENDERER_OVERRIDE_PARAM = 'renderer';

/** Normalize a raw override string to a backend, or `null` if unrecognized. */
function normalizeOverride(raw: string | null | undefined): CanvasBackend | null {
  if (raw === 'pixi') return 'pixi';
  if (raw === 'render-core') return 'render-core';
  return null;
}

/** Read the `?renderer=` override from the current URL (SSR/non-browser safe). */
function readUrlOverride(): CanvasBackend | null {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  try {
    const value = new URLSearchParams(window.location.search).get(RENDERER_OVERRIDE_PARAM);
    return normalizeOverride(value);
  } catch {
    return null;
  }
}

/** Read the sticky `localStorage['renderer']` override (guarded for privacy modes). */
function readStorageOverride(): CanvasBackend | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    return normalizeOverride(window.localStorage.getItem(RENDERER_OVERRIDE_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * The effective canvas backend for THIS load. The runtime override (URL param,
 * then localStorage) wins over the build flag — so a `?renderer=pixi` instantly
 * forces PixiJS even on a `VITE_RENDER_CORE=1` build (the kill-switch), and a
 * `?renderer=render-core` opts in without rebuilding. Default stays PixiJS.
 */
export function resolveCanvasBackend(): CanvasBackend {
  const override = readUrlOverride() ?? readStorageOverride();
  if (override) return override;
  return import.meta.env.VITE_RENDER_CORE === '1' ? 'render-core' : 'pixi';
}

/**
 * Whether the render-core fork is the effective backend (honors the kill-switch).
 * Retained name for callers that only need the boolean; `resolveCanvasBackend`
 * is the richer entry point.
 */
export function useRenderCoreEngine(): boolean {
  return resolveCanvasBackend() === 'render-core';
}
