import { usePanelController, type PanelContextValue } from '@/shared/panel';
import {
  editorPanelPersistence,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import {
  WORK_SPACE_DEFAULT_WIDTH,
  WORK_SPACE_MAX_WIDTH,
  WORK_SPACE_MIN_WIDTH,
} from '../metrics';

/**
 * Width and open state for a work space docked beside the canvas.
 *
 * `side: 'left'` is not about where the space sits in the window — it is the
 * resize semantic: the handle rides the space's inner (right) edge and dragging
 * right grows it, which is exactly what a left-side panel does.
 *
 * Starts collapsed: a space is something you open, not something the editor
 * boots into.
 */
export function useAppShellWorkSpaceController(): PanelContextValue {
  return usePanelController({
    side: 'left',
    defaultWidth: WORK_SPACE_DEFAULT_WIDTH,
    defaultCollapsed: true,
    minWidth: WORK_SPACE_MIN_WIDTH,
    maxWidth: WORK_SPACE_MAX_WIDTH,
    persistence: editorPanelPersistence({
      widthKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.workSpaceCollapsed,
    }),
  });
}
