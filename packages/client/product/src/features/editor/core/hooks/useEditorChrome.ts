import {
  useEditorChromeStore,
  type EditorChrome,
} from '@/features/editor/core/stores/editorChrome';
import {
  WORK_SURFACE_BARE_PANE_INSETS,
  WORK_SURFACE_PANE_INSETS,
} from '@/shared/app-shell/metrics';
import { useBrowserTabs } from './useBrowserTabs';

function useChromePart(part: keyof EditorChrome) {
  const open = useEditorChromeStore((state) => state[part]);
  const update = useEditorChromeStore((state) => state.update);
  return { open, setOpen: (next: boolean) => update({ [part]: next }) };
}

/** Whether the projects sidebar stands left of the container. */
export function useProjectsSidebar() {
  return useChromePart('sidebarOpen');
}

/** Whether the Layers card shows its tree. */
export function useLayersCard() {
  return useChromePart('layersOpen');
}

/** Whether the card over the canvas shows the canvas's options. */
export function useCanvasOptions() {
  return useChromePart('canvasOptionsOpen');
}

/**
 * The page header, and the room it leaves the canvas under it. It stays while
 * browser tabs are open beside the page: the way to them is in it.
 */
export function usePageHeader() {
  const needed = useBrowserTabs().tabs.length > 0;
  const { open: chosen, setOpen } = useChromePart('headerOpen');
  const open = chosen || needed;
  return {
    open,
    /** Null while the header has to stay. */
    toggle: needed ? null : () => setOpen(!open),
    paneInsets: open ? WORK_SURFACE_PANE_INSETS : WORK_SURFACE_BARE_PANE_INSETS,
  };
}
