import { usePanelController, type PanelPersistence } from '@/shared/panel';
import {
  WORK_SPACE_DEFAULT_WIDTH,
  WORK_SPACE_MAX_WIDTH,
  WORK_SPACE_MIN_WIDTH,
} from '../metrics';

interface AppShellWorkSpaceControllerOptions {
  persistence?: PanelPersistence;
  openInitially?: boolean;
  defaultSize?: number;
  defaultCollapsed?: boolean;
}

/**
 * Width and open state for a work space docked beside the canvas.
 *
 * `side: 'left'` is not about where the space sits in the window — it is the
 * resize semantic: the handle rides the space's inner (right) edge and dragging
 * right grows it, which is exactly what a left-side panel does.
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
  openInitially = false,
  defaultSize = WORK_SPACE_DEFAULT_WIDTH,
  defaultCollapsed = true,
}: AppShellWorkSpaceControllerOptions = {}) {
  return usePanelController({
    side: 'left',
    defaultSize,
    defaultCollapsed,
    initialCollapsed: openInitially ? false : undefined,
    minSize: WORK_SPACE_MIN_WIDTH,
    maxSize: WORK_SPACE_MAX_WIDTH,
    persistence,
  });
}
