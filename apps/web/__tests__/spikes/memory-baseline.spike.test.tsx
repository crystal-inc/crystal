import { describe, it } from 'vitest';

/**
 * Phase 0 Spike 4 — Current memory baseline measurement
 *
 * Goal: establish CURRENT main-branch memory footprint as the reference
 * point, so we can attribute the delta to eager-subset bake changes once
 * implemented. This is informational — no automated acceptance criterion.
 *
 * Manual procedure (execute in browser DevTools, NOT vitest):
 *
 *   1. From repo root: `pnpm web:dev`
 *   2. Open http://localhost:5173 in Chrome incognito (cold cache)
 *   3. DevTools → Performance Monitor (Cmd+Shift+P → "Show Performance Monitor")
 *   4. Wait ~5s for boot to settle. Record "JS heap size" and "DOM Nodes".
 *   5. Pick 20 distinct fonts via the picker, type 10 characters into each:
 *      Roboto, Lobster, Pacifico, Source Sans, Playfair, Montserrat,
 *      Poppins, Lato, Open Sans, Raleway, Oswald, Merriweather, Nunito,
 *      PT Sans, Ubuntu, Bebas Neue, Anton, Dancing Script, Caveat,
 *      Permanent Marker.
 *   6. Record peak JS heap + estimated GPU memory.
 *
 * This baseline informs Phase 4 acceptance: "after 20-font session,
 * `performance.measureUserAgentSpecificMemory()` reports < 250MB total."
 * Compare your post-implementation measurement against this baseline.
 */
describe('Spike 4 — Current memory baseline', () => {
  it('documents the manual procedure for measuring main-branch memory baseline', () => {
    // Intentional no-op — manual procedure documented in file header.
  });
});
