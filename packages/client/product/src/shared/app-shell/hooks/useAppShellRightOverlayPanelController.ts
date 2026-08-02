import {
  usePanelController,
  type PanelPersistence,
} from '@/shared/panel';
import {
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_TOP,
} from '../metrics';

interface AppShellRightOverlayPanelControllerOptions {
  persistence?: PanelPersistence;
}

export function useAppShellRightOverlayPanelController({
  persistence,
}: AppShellRightOverlayPanelControllerOptions = {}) {
  return usePanelController({
    side: 'right',
    defaultWidth: PROPERTIES_PANEL_DEFAULT_WIDTH,
    minWidth: 200,
    maxWidth: 600,
    offset: RIGHT_PANEL_OFFSET,
    topOffset: RIGHT_PANEL_TOP,
    persistence,
  });
}
