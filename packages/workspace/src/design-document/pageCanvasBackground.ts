/**
 * The page's light canvas colour and the pattern shared by both themes.
 * An explicit dark colour lives in its own optional page property.
 */
export type PageCanvasBackgroundPattern = 'dots' | 'plain';

export interface PageCanvasBackground {
  readonly color: string;
  readonly pattern: PageCanvasBackgroundPattern;
}

export function parsePageCanvasColor(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 64
    ? value
    : null;
}

/** Reads a stored value back, refusing anything that is not a whole background. */
export function parsePageCanvasBackground(
  value: unknown,
): PageCanvasBackground | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const { color: storedColor, pattern } = value as Record<string, unknown>;
  const color = parsePageCanvasColor(storedColor);
  if (color === null) return null;
  if (pattern !== 'dots' && pattern !== 'plain') return null;
  return { color, pattern };
}

/**
 * Stable light fallback for document previews and saved reader preferences.
 * The editor resolves its own display colour for the active theme.
 */
export const DEFAULT_PAGE_CANVAS_COLOR = '#fafafa';

/**
 * Previews use the page's light colour or the stable fallback so all readers
 * see the same picture regardless of their theme or preferences.
 */
export function pagePreviewBackground(
  page: { readonly canvasBackground: PageCanvasBackground | null } | undefined,
): string {
  return page?.canvasBackground?.color ?? DEFAULT_PAGE_CANVAS_COLOR;
}
