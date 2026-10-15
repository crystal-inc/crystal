/**
 * A page's own canvas background — the colour and pattern its work surface is
 * drawn on. Part of the DOCUMENT, so every collaborator sees the same page the
 * same way; a page without one is drawn with the reader's default.
 */
export type PageCanvasBackgroundPattern = 'dots' | 'plain';

export interface PageCanvasBackground {
  readonly color: string;
  readonly pattern: PageCanvasBackgroundPattern;
}

/** Reads a stored value back, refusing anything that is not a whole background. */
export function parsePageCanvasBackground(
  value: unknown,
): PageCanvasBackground | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const { color, pattern } = value as Record<string, unknown>;
  if (typeof color !== 'string' || color.length === 0 || color.length > 64)
    return null;
  if (pattern !== 'dots' && pattern !== 'plain') return null;
  return { color, pattern };
}
