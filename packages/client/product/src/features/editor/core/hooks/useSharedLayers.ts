import { useCallback, useState, useSyncExternalStore } from 'react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import type { CanvasSession } from '../workspace/canvasSession';
const noop = () => () => {};
/** Shared layer columns follow visible canvas sessions, not open non-canvas tabs. */
export function useSharedLayers() {
  const editor = useEditorSpace();
  const main = useOptionalCanvasSession();
  const [requestedViews, setRequestedViews] = useState<string | null>(null);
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
  const maximizedPaneId = editor?.layout.maximizedPaneId ?? null;
  const canvases = [main, side].filter(
    (session): session is CanvasSession =>
      session !== null &&
      session.binding.isCurrent() &&
      (maximizedPaneId === null || session.descriptor.paneId === maximizedPaneId),
  );
  const viewKey = canvases.map((session) => session.descriptor.viewId).join('\0');
  const canSplit = canvases.length >= 2;
  return {
    side,
    canvases,
    canSplit,
    expanded: canSplit && requestedViews === viewKey,
    toggle: () => setRequestedViews((value) => value === viewKey ? null : viewKey),
    focus: (viewId: string) => editor?.focus(viewId),
  };
}

export type SharedLayersState = ReturnType<typeof useSharedLayers>;
