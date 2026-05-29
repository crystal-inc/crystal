/**
 * resolveFallbackFont — pick the font that should render `codepoint` when the
 * primary `(family, weight, italic)` doesn't cover it.
 *
 * Single source of truth for cross-family fallback resolution, shared by:
 *   - the LAYOUT side (`layoutInternals/coverageSplit`) — decides which font a
 *     run's uncovered cluster renders with;
 *   - the BAKE side (`fonts/resolveRenderFonts`) — decides which font's MSDF
 *     atlas must be baked for that codepoint.
 *
 * Both MUST agree: if layout renders Greek with Inter but the bake-trigger
 * never asks Inter to bake Greek, the glyph paints blank (BUG D — "white space
 * instead of text"). Keeping the resolution in one place is what guarantees
 * lockstep.
 *
 * Lives in `fonts/` rather than `layoutInternals/` so the dependency points the
 * right way: layout depends on font resolution, not the reverse.
 *
 * Resolution order:
 *   1. CJK system fallback chain (`getCoveringSystemFallback`) — Noto Sans
 *      JP / SC / KR per script. Hits first for CJK codepoints.
 *   2. Inter at the primary's same weight + italic. Inter is bundled with
 *      Latin-ext + Cyrillic + Greek + Vietnamese coverage, so the vast
 *      majority of non-CJK fallback needs resolve here.
 *   3. Inter Regular (400, upright) — registered at boot, so this branch
 *      always returns something when Inter is available (italic + bold-italic
 *      in cold-start before dynamic bake lands).
 *   4. null — pathological case (Inter Regular not yet registered, doc opened
 *      before bootstrap completed). Caller keeps the codepoint on the primary.
 */
import { getCoveringSystemFallback, getRegistered } from '../harfbuzzjs/fontRegistry';

export function resolveFallbackFont(
  codepoint: number,
  primaryWeight: number,
  primaryItalic: boolean,
): { family: string; weight: number; italic: boolean } | null {
  // CJK chain first — codepoints in CJK ranges always belong to a Noto
  // family if registered. Skipping this would route CJK chars to Inter
  // (which doesn't have them) and re-tofu.
  const cjk = getCoveringSystemFallback(codepoint);
  if (cjk) {
    return { family: cjk.family, weight: cjk.weight, italic: cjk.italic };
  }

  // Inter at exact weight + italic — preserves typographic intent for Bold
  // and Italic content. Inter italic + bold-italic are dynamic MSDF so they
  // might not be baked yet at cold start; the harfbuzzjs font handles are
  // still registered at bootstrap, so this returns truthy and the FOUT
  // mitigation handles the bake window.
  if (getRegistered('Inter', primaryWeight, primaryItalic)) {
    return { family: 'Inter', weight: primaryWeight, italic: primaryItalic };
  }

  // Inter Regular — registered at boot before any text node can render.
  // Visible style mismatch (bold/italic intent lost) but no tofu.
  if (getRegistered('Inter', 400, false)) {
    return { family: 'Inter', weight: 400, italic: false };
  }

  // Bootstrap not yet complete — defer to caller. Returning null leaves the
  // codepoint on the primary font; the next recompute after bootstrap re-runs
  // this resolver and gets a real answer.
  return null;
}
