import type { FontStyle } from './types';

/**
 * Build the CSS shorthand font string for canvas measurement and PIXI text
 * style. Order matters: `style weight size family` per CSS spec.
 *
 * Shared by `wrap.ts` (for measurement during layout) and `truncate.ts` (for
 * ellipsis-fit measurement). Both must produce identical strings or the
 * truncation position drifts from the laid-out glyphs.
 */
export function buildCanvasFontString(run: {
  fontStyle: FontStyle;
  fontWeight: number;
  fontSize: number;
  fontFamily: string;
}): string {
  const stylePrefix = run.fontStyle === 'italic' ? 'italic ' : '';
  return `${stylePrefix}${run.fontWeight} ${run.fontSize}px ${run.fontFamily}`;
}
