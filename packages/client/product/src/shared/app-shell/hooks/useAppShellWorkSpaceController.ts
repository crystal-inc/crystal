import { usePanelController, type PanelPersistence } from '@/shared/panel';
import {
  WORK_SPACE_DEFAULT_WIDTH,
  WORK_SPACE_MAX_WIDTH,
  WORK_SPACE_MIN_WIDTH,
} from '../metrics';

interface AppShellWorkSpaceControllerOptions {
  persistence?: PanelPersistence;
}

/**
 * Width and open state for a work space docked right of the canvas: its handle
 * rides its left edge, and dragging left grows it.
 *
 * Starts collapsed: a space is something you open, not something the editor
 * boots into.
 *
 * Persistence is injected, never reached for: this hook lives in the shared
 * shell, which the workspace dashboard imports too, so it must not depend on
 * any one feature's storage namespace. The owning template supplies the keys.
 */
export function useAppShellWorkSpaceController({
  persistence,
}: AppShellWorkSpaceControllerOptions = {}) {
  return usePanelController({
    side: 'right',
    defaultSize: WORK_SPACE_DEFAULT_WIDTH,
    defaultCollapsed: true,
    minSize: WORK_SPACE_MIN_WIDTH,
    maxSize: WORK_SPACE_MAX_WIDTH,
    persistence,
  });
}
