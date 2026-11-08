import type { Theme } from '@/shared/types/theme';

const WORKSPACE_PREVIEW_BACKGROUND_COLORS = {
  light: '#ffffff',
  // The file card's own surface in dark (`color.bg.surface`).
  dark: '#2a2a2a',
};

/** The image and its card share one background, including while loading. */
export function workspacePreviewBackgroundColor(theme: Theme): string {
  return WORKSPACE_PREVIEW_BACKGROUND_COLORS[theme];
}
