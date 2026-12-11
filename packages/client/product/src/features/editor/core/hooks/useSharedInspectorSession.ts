import { useCallback, useSyncExternalStore } from 'react';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
const noop = () => () => {};
/**
 * The canvas session the inspector and its controls edit: Main's, read from
 * the editor space so chrome mounted outside the canvas still finds it.
 */
export function useSharedInspectorSession() {
  const local = useOptionalCanvasSession();
  const editor = useEditorSpace();
  return useSyncExternalStore(
    editor?.space.subscribe ?? noop,
    useCallback(
      () => editor?.space.getView('main-canvas')?.canvasSession?.() ?? local,
      [editor, local],
    ),
  );
}
