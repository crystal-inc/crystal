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
 * The registry owns fallback-family policy. This adapter only maps its selected
 * entry back to the legacy layout run shape; it does not name or rank fonts.
 */
import { getTextFallbackRegistered } from '../harfbuzzjs/fontRegistry';

export function resolveFallbackFont(
  _codepoint: number,
  primaryWeight: number,
  primaryItalic: boolean,
): { family: string; weight: number; italic: boolean } | null {
  const fallback = getTextFallbackRegistered(primaryWeight, primaryItalic);
  return fallback
    ? {
        family: fallback.family,
        weight: fallback.weight,
        italic: fallback.italic,
      }
    : null;
}
