import type { CanvasBackground, WorkspaceSettings } from './types';

export const DEFAULT_CANVAS_BACKGROUND: CanvasBackground = {
  pattern: 'dots',
  color: '#eaeaea',
};

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  canvasBackground: DEFAULT_CANVAS_BACKGROUND,
};
