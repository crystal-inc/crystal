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
import { collectRunMissingCodepoints } from '../msdf/msdfRunRenderer';
import { getRegisteredAllSubsets } from '../harfbuzzjs/fontRegistry';
import { isCodepointCoveredByFont } from '../harfbuzzjs/coverageCheck';
import type { LayoutResult } from '../types';

/**
 * Concatenate every run's SOURCE text across all lines, in order — the
 * restyle-vs-edit key for the atomic-font-swap hold.
 *
 * Uses `sourceText` (pre-textCase, the run's slice of the PM document), NOT
 * the painted `text`, so the key is invariant under every RESTYLE: a font /
 * weight / size change leaves it unchanged, and so does a textCase change
 * (uppercase/lowercase alters `text` but not `sourceText`). It's also stable
 * across cross-family coverage splits and wrap re-flow (those slice runs but
 * preserve the source character sequence). It changes only when the document
 * CONTENT changes — exactly the signal the hold needs. List prefixes aren't
 * runs, so they're excluded — consistent across restyles.
 */
export function concatLayoutText(layout: LayoutResult): string {
  let out = '';
  for (const line of layout.lines) {
    for (const run of line.runs) out += run.sourceText;
  }
  return out;
}

/**
 * Can any registered face of `(family, weight, italic)` produce a glyph for
 * `codepoint`? (Memoized cmap lookup per face.) Distinguishes an atlas-missing
 * codepoint that's mid-bake (covered → will land) from one the font simply
 * doesn't have (uncovered → never lands, renders .notdef regardless).
 */
function isCodepointBakeable(
  family: string,
  weight: number,
  italic: boolean,
  codepoint: number,
): boolean {
  const faces = getRegisteredAllSubsets(family, weight, italic);
  for (const face of faces) {
    if (isCodepointCoveredByFont(face.font, codepoint) === true) return true;
  }
  return false;
}

/**
 * Pure core of the per-run readiness decision: a run is ready when it has no
 * atlas-missing glyphs, OR when none of the missing ones are bakeable. A
 * missing-but-bakeable codepoint means a bake is still in flight (block the
 * swap); a missing-and-unbakeable codepoint will NEVER land in the atlas, so
 * it must not gate the swap-hold (else one unsupported character freezes the
 * old paint forever). Exported for direct unit testing of that logic.
 */
export function runReadyFromMissing(
  missing: readonly number[],
  isBakeable: (codepoint: number) => boolean,
): boolean {
  return missing.length === 0 || !missing.some(isBakeable);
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
 * Default readiness: the run's font slot is registered AND its atlas covers
 * every codepoint the font can actually PRODUCE.
 *
 * The atlas-coverage half distinguishes "slot exists but the Cyrillic subset
 * is still baking" (block the swap — a bake is in flight) from "fully ready".
 * The cmap half is the crucial subtlety: a codepoint the font genuinely lacks
 * (no face has a glyph) is filtered out of the bake pipeline up front, so it
 * NEVER lands in the atlas and renders .notdef regardless. If such a codepoint
 * gated readiness, a pure restyle into content containing one obscure
 * unsupported character would hold the old paint FOREVER. So a missing
 * codepoint only blocks the swap when the font can bake it
 * (`anyCodepointBakeable`); otherwise readiness ignores it and the swap
 * proceeds once everything bakeable is baked.
 *
 * (Caveat: if the new font's slot never registers at all — e.g. a network
 * failure loading a web font — `hasMsdfFont` stays false and the hold keeps
 * the previous font on screen. That's a deliberate least-bad degradation:
 * the user sees their prior font rather than blank/tofu, and a re-pick
 * recovers.)
 */
export const defaultRunReady: RunReadyCheck = (family, weight, italic, text) => {
  if (!hasMsdfFont(family, weight, italic)) return false;
  const missing = collectRunMissingCodepoints(family, weight, italic, text);
  return runReadyFromMissing(missing, (cp) =>
    isCodepointBakeable(family, weight, italic, cp),
  );
};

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
