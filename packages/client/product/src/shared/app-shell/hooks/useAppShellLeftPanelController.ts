import {
  usePanelController,
  type PanelPersistence,
} from '@/shared/panel';
import {
  NAVIGATION_PANEL_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OFFSET,
} from '../metrics';

interface AppShellLeftPanelControllerOptions {
  defaultWidth?: number;
  persistence?: PanelPersistence;
}

export function useAppShellLeftPanelController({
  defaultWidth = NAVIGATION_PANEL_DEFAULT_WIDTH,
  persistence,
}: AppShellLeftPanelControllerOptions = {}) {
  return usePanelController({
    side: 'left',
    defaultWidth,
    minWidth: SIDEBAR_MIN_WIDTH,
    maxWidth: SIDEBAR_MAX_WIDTH,
    offset: SIDEBAR_OFFSET,
    persistence,
  });
}
