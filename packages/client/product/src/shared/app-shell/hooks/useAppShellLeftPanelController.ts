import {
  usePanelController,
  type PanelPersistence,
} from '@/shared/panel';
import {
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OFFSET,
  SIDEBAR_WIDTH,
} from '../metrics';

interface AppShellLeftPanelControllerOptions {
  persistence?: PanelPersistence;
}

export function useAppShellLeftPanelController({
  persistence,
}: AppShellLeftPanelControllerOptions = {}) {
  return usePanelController({
    side: 'left',
    defaultWidth: SIDEBAR_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    maxWidth: SIDEBAR_MAX_WIDTH,
    offset: SIDEBAR_OFFSET,
    ownGlass: false,
    persistence,
  });
}
