/**
 * The production canvas backend selector.
 *
 * render-core (Skia/Rust) is the ONLY renderer: the WASM-backed
 * `RenderCoreCanvasEngine` in a browser, the native (Tauri Metal) fork inside a
 * Tauri shell. There is exactly one backend per platform — no PixiJS, no runtime
 * fallback ladder, no URL / localStorage / build kill-switch override. A failed
 * or missing render-core surfaces a visible typed fatal startup state
 * (`useCanvasEngine` → `rendererStatus`), never a silent fallback.
 */

import { isTauri } from '@/shared/host/isTauri';

export type CanvasBackend = 'render-core' | 'render-core-native';

/**
 * The effective canvas backend for THIS load: the native Metal fork inside a
 * Tauri shell, the WASM fork in a browser. SSR/non-browser safe — `isTauri()`
 * guards its own `window` access.
 */
export function resolveCanvasBackend(): CanvasBackend {
  return isTauri() ? 'render-core-native' : 'render-core';
}
