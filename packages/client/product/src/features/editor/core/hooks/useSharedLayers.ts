import { useCallback, useState, useSyncExternalStore } from 'react';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
const noop = () => () => {};
/** Side disclosure belongs to shared editor chrome, independently of Main root count. */
export function useSharedLayers() {
  const editor = useEditorSpace();
  const [requested, setRequested] = useState(false);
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
  return {
    side,
    maximized:
      editor?.layout.maximizedPaneId === 'side' && editor.side !== null,
    visible:
      (requested || editor?.layout.maximizedPaneId === 'side') && side !== null,
    toggle: () => setRequested((value) => !value),
    focus: (viewId: string) => editor?.focus(viewId),
  };
}
