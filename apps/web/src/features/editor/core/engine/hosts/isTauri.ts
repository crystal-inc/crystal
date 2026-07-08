/**
 * Whether the app is running inside a Tauri v2 native shell (vs a plain browser).
 *
 * Tauri v2 injects `__TAURI_INTERNALS__` onto `window` in every webview it hosts,
 * regardless of whether the `withGlobalTauri` convenience (`window.__TAURI__`) is
 * enabled — so it is the reliable runtime discriminator. This drives the default
 * canvas backend: inside Tauri we default to the native Metal render-core
 * (`render-core-native`); in a browser we default to the WASM render-core.
 *
 * Guarded for non-browser / SSR contexts (`window` may be undefined).
 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
