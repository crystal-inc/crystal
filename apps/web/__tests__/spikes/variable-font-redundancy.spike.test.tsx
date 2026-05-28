import { describe, it } from 'vitest';

/**
 * Phase 0 Spike 5 — Variable-font multi-weight bake redundancy count
 *
 * Goal: quantify whether Inter Variable used at Regular/Italic/Bold/
 * Bold-Italic creates 4 SEPARATE atlases of the same ~2600 glyphs at
 * different `wght` axis values (4× memory + bake) vs 1 shared atlas.
 *
 * If redundancy ≥ 3× confirmed → escalate the variable-font shared-atlas
 * follow-up to P0 (do BEFORE shipping this PR). If 1×-2× → spec's
 * "P1 follow-up" classification holds.
 *
 * Manual procedure (browser DevTools instrumentation):
 *
 *   1. Add a temporary counter to `sdfFontBuilder.ts`:
 *        const _COUNTER = { atlases: 0, glyphs: 0 };
 *        export function __getBakeCounter() { return { ..._COUNTER }; }
 *      Increment `atlases` at the end of `buildDynamicBitmapFont`,
 *      `glyphs` += plan.length at the end of `appendGlyphsToFont` success.
 *
 *   2. `pnpm web:dev` → http://localhost:5173 (cold cache)
 *
 *   3. Type single character "a" in Inter Regular
 *   4. Cmd+B → type "a" (Bold)
 *   5. Cmd+I → type "a" (Italic)
 *   6. Cmd+B Cmd+I → type "a" (Bold-Italic)
 *
 *   7. In DevTools Console:
 *        const { __getBakeCounter } = await import('@repo/renderer');
 *        console.log(__getBakeCounter());
 *
 *   Expected outcomes:
 *     - 4 atlases + 4 glyphs typed = 4× redundancy → P0 escalation
 *     - 1 atlas + 4 glyphs        = NO redundancy → spec holds
 *     - In-between = report exact numbers
 *
 *   8. REVERT the instrumentation before committing other work.
 *
 * This spike does not automatically pass/fail — the measurement informs
 * Phase 6 prioritization.
 */
describe('Spike 5 — Variable-font multi-weight redundancy', () => {
  it('documents the manual procedure for measuring atlas redundancy', () => {
    // Intentional no-op — manual procedure documented in file header.
  });
});
