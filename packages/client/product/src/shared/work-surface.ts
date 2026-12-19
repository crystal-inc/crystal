import { DEFAULT_PAGE_CANVAS_COLOR } from '@repo/workspace';
import type { Theme } from './types/theme';

// Keep the stored default shared with older clients and document previews.
export const DEFAULT_WORK_SURFACE_COLOR = DEFAULT_PAGE_CANVAS_COLOR;
const LIGHT_WORK_SURFACE_COLOR = '#f8f8f8';
export const DARK_WORK_SURFACE_COLOR = '#242424';

/** Fallback before a page supplies its own colour for the active theme.
 * The original reader preference only stores a light colour. */
export function resolveWorkSurfaceColor(
  readerColor: string,
  theme: Theme,
): string {
  if (theme === 'dark') return DARK_WORK_SURFACE_COLOR;
  return readerColor.trim().toLowerCase() === DEFAULT_WORK_SURFACE_COLOR
    ? LIGHT_WORK_SURFACE_COLOR
    : readerColor;
}
