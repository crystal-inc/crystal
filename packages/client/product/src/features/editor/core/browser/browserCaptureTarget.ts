import type { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';

const MAIN_CANVAS_VIEW_ID = 'main-canvas';

/**
 * The canvas a browser capture lands in: the side/split canvas if one is open,
 * else the main canvas. When the browser itself occupies the side pane, that
 * view has no canvas session and the main canvas — the one beside it — wins.
 */
export function browserCaptureTarget(
  editor: ReturnType<typeof useEditorSpace>,
): CanvasSession | null {
  if (!editor) return null;
  const candidates = [
    editor.side?.adapter.descriptor.viewId,
    MAIN_CANVAS_VIEW_ID,
  ];
  for (const viewId of candidates) {
    if (!viewId) continue;
    const session = editor.space.getView(viewId)?.canvasSession?.();
    if (session?.binding.isCurrent()) return session;
  }
  return null;
}
