import type { EditorPaneLayout } from './editorPaneLayout';
/** Layout and camera publication share this partition; shares are UI geometry, not quotas. */
export function splitEditorWidth(width: number, layout?: EditorPaneLayout) {
  const side =
    layout?.maximizedPaneId === 'side'
      ? width
      : width * (layout?.shares.side ?? 1 / 3);
  return { main: width - side, side };
}
