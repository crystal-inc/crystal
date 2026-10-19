import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';

/**
 * Tabs follow pane presentation; their content identities never move.
 *
 * `split` — both panes on screen: the titlebar stays one full-width bar and the
 * active page's tab names both panes. `full` — a pane is maximized and the side
 * views show as a strip of their own.
 */
export function useEditorTitlebarLayout() {
  const editor = useEditorSpace();
  const visible = editor?.sidePaneVisible ?? false;
  return {
    split: visible && editor?.layout.maximizedPaneId === null,
    full: visible && editor?.layout.maximizedPaneId !== null,
  };
}
