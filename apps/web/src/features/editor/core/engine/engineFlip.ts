/**
 * THE FLIP FLAG (Task 9b.9 seam — gated fully in 9e).
 *
 * Single boolean seam selecting the live canvas renderer: the PixiJS
 * `CanvasEngine` (default) or the forked `RenderCoreCanvasEngine` (Skia/Rust/
 * WASM via render-core). Default OFF — this build stage makes the fork
 * CONSTRUCTIBLE + correct; it does NOT flip users. 9e wires the real gate
 * (build flag / per-workspace opt-in / staged rollout) on top of this seam.
 *
 * Read once at engine construction. `VITE_RENDER_CORE=1` opts in (dev only).
 */
export function useRenderCoreEngine(): boolean {
  return import.meta.env.VITE_RENDER_CORE === '1';
}
