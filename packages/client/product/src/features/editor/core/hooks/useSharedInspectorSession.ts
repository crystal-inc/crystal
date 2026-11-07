import { useStore } from 'zustand';
import { useCanvasPorts } from './useCanvasState';
import { useCallback, useSyncExternalStore } from 'react';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { panelCanvasChromeSession } from '../workspace/useWorkSurfacePanes';
const noop = () => () => {};
export function useSharedInspectorSession() {
  const local = useOptionalCanvasSession();
  const editor = useEditorSpace();
  const main = editor?.space.getView('main-canvas')?.canvasSession?.() ?? local;
  const candidate = useSyncExternalStore(
    editor?.space.subscribe ?? noop,
    useCallback(() => {
      if (editor?.panelSpace) return panelCanvasChromeSession(editor);
      const focused = editor?.space.getFocusedViewId();
      const adapter = focused ? editor?.space.getView(focused) : undefined;
      const candidate = adapter?.canvasSession?.();
      return candidate?.binding.isCurrent() ? candidate : main;
    }, [editor, main]),
  );
  const ports = useCanvasPorts();
  const status = useStore(
    candidate?.binding.state.rendererStatus ?? ports.rendererStatus,
    (state) => state.status.kind,
  );
  return status === 'fatal' ? (editor?.panelSpace ? null : main) : candidate;
}
