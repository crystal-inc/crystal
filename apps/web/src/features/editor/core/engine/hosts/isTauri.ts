/**
 * Whether the app is running inside a Tauri v2 native shell (vs a plain browser).
 *
 * Tauri v2 injects `__TAURI_INTERNALS__` onto `window` in every webview it hosts,
 * regardless of whether the `withGlobalTauri` convenience (`window.__TAURI__`) is
 * enabled — so it is the reliable runtime discriminator. This drives the default
 * canvas backend: inside Tauri we default to the native Metal render-core
 * (`render-core-native`); in a browser we default to the WASM render-core.
 *
 * COUPLING NOTE (deliberate, safe): detection keys off `__TAURI_INTERNALS__` here,
 * but the native host's DEFAULT invoke resolution (`tauriRenderCoreHost.ts`) reads
 * `window.__TAURI__.core.invoke` — the `withGlobalTauri` global. Our
 * `tauri.conf.json` sets `withGlobalTauri: true`, so both are present. If it were
 * ever flipped off, `isTauri()` would stay true but `createTauriRenderCoreHost`
 * would THROW (no invoke) — which the mount chain catches and gracefully descends
 * to the WASM backend. So the two-global split degrades safely, never wedges.
 *
 * Guarded for non-browser / SSR contexts (`window` may be undefined).
 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}
