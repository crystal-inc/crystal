import {
  usePanelController,
  type PanelPersistence,
} from '@/shared/panel';
import {
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_TOP,
  RIGHT_PANEL_WIDTH,
} from '../metrics';

interface AppShellRightOverlayPanelControllerOptions {
  persistence?: PanelPersistence;
}

export function useAppShellRightOverlayPanelController({
  persistence,
}: AppShellRightOverlayPanelControllerOptions = {}) {
  return usePanelController({
    side: 'right',
    defaultWidth: RIGHT_PANEL_WIDTH,
    minWidth: 200,
    maxWidth: 600,
    offset: RIGHT_PANEL_OFFSET,
    topOffset: RIGHT_PANEL_TOP,
    persistence,
  });
}
