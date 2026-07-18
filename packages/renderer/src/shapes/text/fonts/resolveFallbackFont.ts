/**
 * resolveFallbackFont — pick the font that should render `codepoint` when the
 * primary `(family, weight, italic)` doesn't cover it.
 *
 * Single source of truth for cross-family fallback resolution used by
 * `layoutInternals/coverageSplit` to choose the font for an uncovered cluster.
 *
 * Lives in `fonts/` rather than `layoutInternals/` so the dependency points the
 * right way: layout depends on font resolution, not the reverse.
 *
 * Resolution order:
 *   1. Inter at the primary's same weight + italic. Inter is bundled with
 *      Latin-ext + Cyrillic + Greek + Vietnamese coverage, so the vast
 *      majority of non-CJK fallback needs resolve here.
 *   2. Inter Regular (400, upright) — registered at boot, so this branch
 *      always returns something when Inter is available (italic + bold-italic
 *      during cold start).
 *   3. null — pathological case (Inter Regular not yet registered, doc opened
 *      before bootstrap completed). Caller keeps the codepoint on the primary.
 */
import { getRegistered } from '../harfbuzzjs/fontRegistry';

export function resolveFallbackFont(
  _codepoint: number,
  primaryWeight: number,
  primaryItalic: boolean,
): { family: string; weight: number; italic: boolean } | null {
  // Inter at exact weight + italic — preserves typographic intent for Bold
  // and Italic content. The harfbuzzjs font handles are registered at bootstrap,
  // so this returns truthy and the FOUT mitigation handles the load window.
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
