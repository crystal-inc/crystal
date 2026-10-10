import { splitEditorWidth } from '../editor-space/splitEditorWidth';
import { useEditorSpace } from '../workspace/EditorSpaceContext';

/** Canvas chrome spans adjacent canvases, stopping before other side content. */
export function useCanvasChromeRightInset() {
  const editor = useEditorSpace();
  if (!editor?.sidePaneShown || editor.side?.adapter.canvasSession) return 0;
  return splitEditorWidth(editor.workArea.width, editor.layout).side;
}
