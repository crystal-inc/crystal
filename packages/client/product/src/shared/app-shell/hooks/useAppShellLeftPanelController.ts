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
  defaultSize?: number;
  persistence?: PanelPersistence;
}

export function useAppShellLeftPanelController({
  defaultSize = NAVIGATION_PANEL_DEFAULT_WIDTH,
  persistence,
}: AppShellLeftPanelControllerOptions = {}) {
  return usePanelController({
    side: 'left',
    defaultSize,
    minSize: SIDEBAR_MIN_WIDTH,
    maxSize: SIDEBAR_MAX_WIDTH,
    offset: SIDEBAR_OFFSET,
    persistence,
  });
}
