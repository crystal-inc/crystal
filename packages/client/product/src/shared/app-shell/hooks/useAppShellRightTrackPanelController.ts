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
  /** Where the panel's top edge sits. Defaults to clearing one bar row; a host
   *  with a taller header passes its own. */
  topOffset?: number;
}

export function useAppShellRightTrackPanelController({
  defaultCollapsed,
  persistence,
  topOffset = APP_SHELL_BAR_HEIGHT,
}: AppShellRightTrackPanelControllerOptions = {}) {
  return usePanelController({
    side: 'right',
    defaultWidth: HISTORY_PANEL_DEFAULT_WIDTH,
    defaultCollapsed,
    minWidth: 200,
    maxWidth: 600,
    offset: RIGHT_TRACK_PANEL_OFFSET,
    topOffset,
    persistence,
  });
}
