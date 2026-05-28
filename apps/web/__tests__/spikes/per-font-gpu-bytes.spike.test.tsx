import { describe, it } from 'vitest';

/**
 * Phase 0 Spike 6 — Per-font GPU memory calibration
 *
 * Goal: measure actual GPU MB per typical font atlas to calibrate the
 * `AVG_FONT_GPU_MB = 6` constant used by `calculateActiveFontCap()`
 * (Phase 4). If measured avg differs significantly from 6MB, the cap
 * formula needs adjustment.
 *
 * Manual procedure (browser DevTools):
 *
 *   1. Implementation must land first (Phase 1-3) so atlases exist.
 *   2. `pnpm web:dev` → http://localhost:5173 (cold cache)
 *   3. Load 10 representative fonts (one at a time via picker, type into each):
 *      Inter, Roboto, Lobster, Pacifico, Source Sans, Playfair,
 *      Montserrat, Noto Sans, Poppins, Lato.
 *   4. For each, type chars from Latin + Latin-Ext + Cyrillic to force eager bake.
 *   5. In DevTools Console:
 *        const fonts = ['Inter', 'Roboto', 'Lobster', 'Pacifico',
 *                       'Source Sans', 'Playfair', 'Montserrat',
 *                       'Noto Sans', 'Poppins', 'Lato'];
 *        const sizes = fonts.map(name => {
 *          const f = PIXI.Cache.get(`${name}-400-normal-MSDF-bitmap`);
 *          if (!f) return null;
 *          return f.pages.reduce((acc, p) =>
 *            acc + (p.texture.source.resource.byteLength ?? 0), 0);
 *        }).filter(x => x !== null);
 *        const avgMB = sizes.reduce((a, b) => a + b, 0) / sizes.length / 1024 / 1024;
 *        const sorted = [...sizes].sort((a, b) => a - b);
 *        const p95MB = sorted[Math.floor(sorted.length * 0.95)] / 1024 / 1024;
 *        console.log(`avgMB: ${avgMB.toFixed(2)}, p95MB: ${p95MB.toFixed(2)}`);
 *
 *   Acceptance:
 *     - avg < 4 MB → spec's `AVG_FONT_GPU_MB = 6` is conservative, can lower to 4.
 *     - 4 ≤ avg ≤ 8 MB → spec value holds.
 *     - avg > 10 MB → raise the constant; cap formula needs adjustment.
 *
 *   6. Update `AVG_FONT_GPU_MB` in `calculateActiveFontCap.ts` if needed.
 */
describe('Spike 6 — Per-font GPU memory calibration', () => {
  it('documents the manual procedure for measuring per-font atlas bytes', () => {
    // Intentional no-op — manual procedure documented in file header.
  });
});
