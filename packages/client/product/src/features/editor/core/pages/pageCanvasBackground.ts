import type { WorkspacePage } from '@repo/workspace';
import type { Theme } from '@/shared/types/theme';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import type { CanvasBackgroundPreferences } from '../stores/canvasPreferences';

/**
 * The page owns one colour per theme and a shared pattern. Resolve these
 * together for the renderer, the shell and the colour picker. An explicit
 * choice counts even if it matches the other theme's default.
 */
export function effectivePageCanvasBackground(
  page: Pick<WorkspacePage, 'canvasBackground' | 'darkCanvasColor'> | undefined,
  readerDefault: CanvasBackgroundPreferences,
  theme: Theme,
): CanvasBackgroundPreferences {
  const background = page?.canvasBackground;
  const color = theme === 'dark' ? page?.darkCanvasColor : background?.color;
  return {
    color: color ?? resolveWorkSurfaceColor(readerDefault.color, theme),
    pattern: background?.pattern ?? readerDefault.pattern,
  };
}
