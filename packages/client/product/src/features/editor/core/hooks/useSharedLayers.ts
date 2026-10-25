import { useCallback, useSyncExternalStore } from 'react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useActiveEditorPane } from '../workspace/useActiveEditorPane';
const noop = () => () => {};
/**
 * Which canvas the one layers panel lists: the FOCUSED one. Clicking into the
 * side canvas — or choosing its half of the split tab — turns the panel to its
 * layers, and Main takes it back the same way; there is no second tree to
 * disclose.
 */
export function useSharedLayers() {
  const editor = useEditorSpace();
  const activePane = useActiveEditorPane();
  const sideId = editor?.side?.adapter.descriptor.viewId;
  const side = useSyncExternalStore(
    editor?.space.subscribe ?? noop,
    useCallback(() => {
      const session = sideId
        ? editor?.space.getView(sideId)?.canvasSession?.()
        : undefined;
      return session?.binding.isCurrent() ? session : null;
    }, [editor, sideId]),
  );
  const maximized =
    editor?.layout.maximizedPaneId === 'side' && editor.side !== null;
  return {
    side,
    maximized,
    /** Whether two canvases are on screen at once, Main beside the side one. */
    split: side !== null && editor?.layout.maximizedPaneId === null,
    /** Whether the panel lists the side canvas rather than Main. */
    showsSide: side !== null && (maximized || activePane === 'side'),
    focus: (viewId: string) => editor?.focus(viewId),
  };
}
