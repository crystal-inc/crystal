import type { Theme } from '@/shared/types/theme';

const WORKSPACE_PREVIEW_BACKGROUND_COLORS = {
  light: '#ffffff',
  // Matches the header's dark --app-shell-bg token.
  dark: '#101010',
};

/** The image and its card share one background, including while loading. */
export function workspacePreviewBackgroundColor(theme: Theme): string {
  return WORKSPACE_PREVIEW_BACKGROUND_COLORS[theme];
}
