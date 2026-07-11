/**
 * THE FLIP FLAG (Task 9b.9 seam → wired into the production editor in 9e.1).
 *
 * Selects the live canvas renderer: the forked `RenderCoreCanvasEngine`
 * (Skia/Rust/WASM via render-core — the DEFAULT since the phase-9 flip) or the
 * legacy PixiJS `CanvasEngine`. A RUNTIME override (URL param / localStorage) and
 * an explicit `VITE_RENDER_CORE=0` build opt-out both fall back to PixiJS — the
 * instant kill-switch the rollout/retire stages rely on without a rebuild.
 *
 * Resolution precedence (first match wins):
 *   1. `?renderer=pixi` | `?renderer=render-core` | `?renderer=render-core-native`
 *                                                    (URL param — convenience + kill-switch)
 *   2. `localStorage['renderer']` = same values     (sticky per-browser override)
 *   3. `VITE_RENDER_CORE === '0'` → PixiJS           (explicit build opt-out / kill-switch)
 *   4. `isTauri() ? 'render-core-native' : 'render-core'`   (the default — THE FLIP)
 *
 * The `render-core-native` rung (native Metal render-core over Tauri IPC) is the
 * default INSIDE a Tauri shell; a browser load never resolves to it unless an
 * explicit override forces it. `?renderer=render-core` is the in-Tauri
 * kill-switch back to the WASM render-core; `?renderer=pixi` the full kill-switch.
 */

import { isTauri } from '@/features/editor/core/engine/hosts/isTauri';

export type CanvasBackend = 'pixi' | 'render-core' | 'render-core-native';

/** localStorage key holding a sticky per-browser renderer override. */
export const RENDERER_OVERRIDE_STORAGE_KEY = 'renderer';

/** URL query param name holding a per-load renderer override. */
export const RENDERER_OVERRIDE_PARAM = 'renderer';

/** Normalize a raw override string to a backend, or `null` if unrecognized. */
function normalizeOverride(raw: string | null | undefined): CanvasBackend | null {
  if (raw === 'pixi') return 'pixi';
  if (raw === 'render-core') return 'render-core';
  if (raw === 'render-core-native') return 'render-core-native';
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
 * then localStorage) wins over the build flag — so `?renderer=pixi` instantly
 * forces PixiJS (the kill-switch) and `?renderer=render-core` forces the fork.
 * With no override, render-core is the DEFAULT (the flip); only an explicit
 * `VITE_RENDER_CORE=0` build falls back to PixiJS.
 */
export function resolveCanvasBackend(): CanvasBackend {
  const override = readUrlOverride() ?? readStorageOverride();
  if (override) return override;
  if (import.meta.env.VITE_RENDER_CORE === '0') return 'pixi';
  return isTauri() ? 'render-core-native' : 'render-core';
}

/**
 * Whether ANY render-core backend (WASM or native) is the effective one — i.e.
 * NOT the PixiJS kill-switch. Retained name for callers that only need the
 * boolean; `resolveCanvasBackend` is the richer entry point.
 */
export function useRenderCoreEngine(): boolean {
  return resolveCanvasBackend() !== 'pixi';
}
