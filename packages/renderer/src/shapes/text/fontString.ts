import type { FontStyle } from './types';

/**
 * Build the CSS shorthand font string for canvas measurement and PIXI text
 * style. Order matters: `style weight size family` per CSS spec.
 *
 * Shared by `wrap.ts` (for measurement during layout) and `truncate.ts` (for
 * ellipsis-fit measurement). Both must produce identical strings or the
 * truncation position drifts from the laid-out glyphs.
 */
/**
 * Quote the family and append a fallback chain so text whose font hasn't
 * loaded (e.g. a Google font from a .fig import still downloading, or simply
 * unavailable) renders in Inter / a generic sans-serif rather than the canvas
 * default serif. Quoting also makes multi-word families ("Lexend Deca") valid.
 */
export function fontFamilyWithFallback(family: string): string {
  const fallbacks = family === 'Inter' ? ['sans-serif'] : ['"Inter"', 'sans-serif'];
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
