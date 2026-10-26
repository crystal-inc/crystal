import { DEFAULT_PAGE_CANVAS_COLOR } from '@repo/workspace';
import type { Theme } from './types/theme';

export const DEFAULT_WORK_SURFACE_COLOR = DEFAULT_PAGE_CANVAS_COLOR;
export const DARK_WORK_SURFACE_COLOR = '#242424';

/** Let the default canvas follow the app theme without overriding a chosen color. */
export function resolveWorkSurfaceColor(color: string, theme: Theme): string {
  return theme === 'dark' && color === DEFAULT_WORK_SURFACE_COLOR
    ? DARK_WORK_SURFACE_COLOR
    : color;
}
