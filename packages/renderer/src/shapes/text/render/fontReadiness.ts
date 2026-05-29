/**
 * Swap-readiness check for the atomic-font-swap hold in `TextShape`.
 *
 * When the user changes a text node's font to one whose MSDF atlas isn't
 * baked yet (a cold Google font, or a bundled font's not-yet-baked subset),
 * the dynamic SDF worker takes ~100ms-2s to bake the needed glyphs. During
 * that window the new layout paints with missing glyphs — blank gaps where
 * the atlas lacks coverage, plus cross-family fallback runs flickering in
 * and out as the layout re-splits. The fix is to keep painting the LAST
 * fully-baked layout (the old font) until the new one is completely ready,
 * then swap atomically.
 *
 * These two pure helpers are the decision inputs:
 *   - `concatLayoutText` keys "is this a pure restyle?" — the hold only
 *     applies when the visible text is unchanged (font/size/weight edit),
 *     never when the user is typing (text edit must show every keystroke).
 *   - `isLayoutFullyBaked` answers "can the new layout paint every glyph
 *     right now?" — false means at least one run's atlas isn't ready, so the
 *     caller holds.
 *
 * Both are pure (no PixiJS / registry access in their signatures) — the
 * registry-backed per-run probe is injected via `RunReadyCheck` so the layout
 * walk is unit-testable without a live atlas.
 */
import { hasMsdfFont } from '../msdf';
import { runMissingCharCount } from '../msdf/msdfRunRenderer';
import type { LayoutResult } from '../types';

/**
 * Concatenate every run's painted text across all lines, in order. Stable
 * across cross-family coverage splits (a run rendered as one Montserrat run
 * vs. split into Lobster + Inter sub-runs yields the same string), so it's a
 * reliable "same visible text" signal for the restyle-vs-edit decision.
 * Excludes list prefixes (they aren't runs) — consistent across font changes.
 */
export function concatLayoutText(layout: LayoutResult): string {
  let out = '';
  for (const line of layout.lines) {
    for (const run of line.runs) out += run.text;
  }
  return out;
}

/**
 * Predicate: can a run's (family, weight, italic) font paint `text` right now?
 * Injected into `isLayoutFullyBaked` so the layout walk stays unit-testable.
 */
export type RunReadyCheck = (
  family: string,
  weight: number,
  italic: boolean,
  text: string,
) => boolean;

/**
 * Default readiness: the run's font slot is registered in the MSDF registry
 * AND its atlas covers every codepoint in the run. The atlas-coverage half is
 * what distinguishes "slot exists but the Cyrillic subset is still baking"
 * from "fully ready" — `hasMsdfFont` alone only reports slot presence.
 */
export const defaultRunReady: RunReadyCheck = (family, weight, italic, text) =>
  hasMsdfFont(family, weight, italic) &&
  runMissingCharCount(family, weight, italic, text) === 0;

/**
 * True when every non-empty run in the layout can paint its full text right
 * now. A false result means at least one run would show blank glyphs (atlas
 * bake in flight), so the caller should hold the previous fully-baked paint
 * instead of flashing gaps.
 */
export function isLayoutFullyBaked(
  layout: LayoutResult,
  isRunReady: RunReadyCheck = defaultRunReady,
): boolean {
  for (const line of layout.lines) {
    for (const run of line.runs) {
      if (run.text.length === 0) continue;
      const italic = run.fontStyle === 'italic';
      if (!isRunReady(run.fontFamily, run.fontWeight, italic, run.text)) {
        return false;
      }
    }
  }
  return true;
}
