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
  persistence?: PanelPersistence;
}

export function useAppShellRightTrackPanelController({
  persistence,
}: AppShellRightTrackPanelControllerOptions = {}) {
  return usePanelController({
    side: 'right',
    defaultWidth: HISTORY_PANEL_DEFAULT_WIDTH,
    minWidth: 200,
    maxWidth: 600,
    offset: RIGHT_TRACK_PANEL_OFFSET,
    topOffset: APP_SHELL_BAR_HEIGHT,
    persistence,
  });
}
