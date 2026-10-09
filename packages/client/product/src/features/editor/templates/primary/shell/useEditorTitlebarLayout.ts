import { splitEditorWidth } from '@/features/editor/core/editor-space/splitEditorWidth';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { WORK_SURFACE_GUTTER } from '@/shared/app-shell';

/** Tabs follow pane presentation; their content identities never move. */
export function useEditorTitlebarLayout() {
  const editor = useEditorSpace();
  const visible = editor?.sidePaneVisible ?? false;
  const split = visible && editor?.layout.maximizedPaneId === null;
  return {
    split,
    full: visible && editor?.layout.maximizedPaneId !== null,
    sideWidth: split
      ? splitEditorWidth(editor.workArea.width, editor.layout).side +
        WORK_SURFACE_GUTTER
      : 0,
  };
}
