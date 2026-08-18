import {
  usePanelController,
  type PanelPersistence,
} from '@/shared/panel';
import {
  APP_SHELL_BAR_HEIGHT,
  HISTORY_PANEL_DEFAULT_WIDTH,
  RIGHT_TRACK_PANEL_OFFSET,
} from '../metrics';

interface AppShellRightTrackPanelControllerOptions {
  defaultCollapsed?: boolean;
  persistence?: PanelPersistence;
}

export function useAppShellRightTrackPanelController({
  defaultCollapsed,
  persistence,
}: AppShellRightTrackPanelControllerOptions = {}) {
  return usePanelController({
    side: 'right',
    defaultSize: HISTORY_PANEL_DEFAULT_WIDTH,
    defaultCollapsed,
    minSize: 200,
    maxSize: 600,
    offset: RIGHT_TRACK_PANEL_OFFSET,
    topOffset: APP_SHELL_BAR_HEIGHT,
    persistence,
  });
}
