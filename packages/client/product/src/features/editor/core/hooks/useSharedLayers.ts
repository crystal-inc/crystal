import { useCallback, useSyncExternalStore } from 'react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useActiveEditorPane } from '../workspace/useActiveEditorPane';
import { panelCanvasChromeSession } from '../workspace/useWorkSurfacePanes';
const noop = () => () => {};
/**
 * Which canvas the one layers panel lists: the FOCUSED one. Clicking into the
 * side canvas — or choosing its half of the split tab — turns the panel to its
 * layers, and Main takes it back the same way; there is no second tree to
 * disclose. While Main shows a browser instead of its canvas, the side canvas
 * is the only one on screen, so the panel lists it whatever has the focus.
 */
export function useSharedLayers() {
  const editor = useEditorSpace();
  const activePane = useActiveEditorPane();
  const sideId = editor?.side?.adapter.descriptor.viewId;
  const side = useSyncExternalStore(
    editor?.space.subscribe ?? noop,
    useCallback(() => {
      if (editor?.panelSpace) return panelCanvasChromeSession(editor);
      const session = sideId
        ? editor?.space.getView(sideId)?.canvasSession?.()
        : undefined;
      return session?.binding.isCurrent() ? session : null;
    }, [editor, sideId]),
  );
  // How many top-level layers the side canvas has, followed live, so the
  // panel can leave as it does on a page with nothing on it.
  const sideScene = side?.binding.state.scene;
  const sideGraph = useSyncExternalStore(
    sideScene?.subscribe ?? noop,
    useCallback(() => sideScene?.getState().graph ?? null, [sideScene]),
  );
  const sideLayerCount = useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        sideGraph ? sideGraph.subscribeChildren(null, changed) : () => {},
      [sideGraph],
    ),
    useCallback(() => sideGraph?.getRootIds().length ?? 0, [sideGraph]),
  );
  const maximized =
    editor?.layout.maximizedPaneId === 'side' && editor.side !== null;
  const mainIsCanvas =
    editor?.mainContent?.adapter.descriptor.resource.kind !== 'browser';
  const spaceViewId =
    side?.descriptor.viewId === 'main-canvas'
      ? editor?.borrowedMainId
      : side?.descriptor.viewId;
  const spacePane = editor?.panelSpace?.find(
    (pane) => pane.activeViewId === spaceViewId,
  );
  return {
    side,
    canvasLayers: spacePane?.tabs.find(
      ({ adapter }) => adapter.descriptor.viewId === spaceViewId,
    )?.canvasLayers,
    maximized,
    /** Whether two canvases are on screen at once, Main beside the side one. */
    split:
      side !== null &&
      !editor?.panelSpace &&
      mainIsCanvas &&
      editor?.layout.maximizedPaneId === null,
    /** Whether the panel lists the side canvas rather than Main. */
    showsSide:
      side !== null &&
      (!!editor?.panelSpace ||
        maximized ||
        !mainIsCanvas ||
        activePane === 'side'),
    /** Whether the side canvas has any layers to list. */
    sideHasLayers: sideLayerCount > 0,
    focus: (viewId: string) => editor?.focus(viewId),
  };
}
