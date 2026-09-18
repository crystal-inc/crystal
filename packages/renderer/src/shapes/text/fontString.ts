import type { FontStyle } from './types';
import { getTextFallbackRegistered } from './harfbuzzjs/fontRegistry';

/**
 * Build the CSS shorthand font string for canvas measurement. Order matters:
 * `style weight size family` per CSS spec.
 *
 * Shared by `wrap.ts` (for measurement during layout) and `truncate.ts` (for
 * ellipsis-fit measurement). Both must produce identical strings or the
 * truncation position drifts from the laid-out glyphs.
 */
/**
 * Quote the family and append a fallback chain so text whose font hasn't
 * loaded (e.g. a Google font from a .fig import still downloading, or simply
 * unavailable) renders in the same one registry-selected fallback family as
 * render-core, then a generic sans-serif. Quoting also makes multi-word
 * families ("Lexend Deca") valid.
 */
export function fontFamilyWithFallback(family: string): string {
  const fallbackFamily = getTextFallbackRegistered()?.family;
  const fallbacks =
    fallbackFamily && fallbackFamily !== family
      ? [`"${fallbackFamily}"`, 'sans-serif']
      : ['sans-serif'];
  return [`"${family}"`, ...fallbacks].join(', ');
}

export function buildCanvasFontString(run: {
  fontStyle: FontStyle;
  fontWeight: number;
  fontSize: number;
  fontFamily: string;
}): string {
  const stylePrefix = run.fontStyle === 'italic' ? 'italic ' : '';
  return `${stylePrefix}${run.fontWeight} ${run.fontSize}px ${fontFamilyWithFallback(run.fontFamily)}`;
}
