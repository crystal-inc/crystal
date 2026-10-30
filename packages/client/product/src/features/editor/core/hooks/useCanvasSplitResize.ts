import { useRef } from 'react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  clampPanelSize,
  type PanelContextValue,
} from '@/shared/panel';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { splitEditorWidth } from '../editor-space/splitEditorWidth';
/** Adapt the shared panel gesture to the editor's resource-independent partition. */
export function useCanvasSplitResize(width: number): PanelContextValue {
  const editor = useEditorSpace();
  const dragWidth = useRef<number | null>(null);
  const minSize = Math.min(PANEL_RESIZE_HANDLE_THICKNESS, width / 2);
  const maxSize = Math.max(minSize, width - minSize);
  return {
    state: {
      collapsed: false,
      size: splitEditorWidth(width, editor?.layout).side,
      // The handle resizes the second view, on whichever side it sits.
      side: editor?.mainSide === 'right' ? 'left' : 'right',
      offset: 0,
      topOffset: 0,
    },
    actions: {
      toggle: () => {},
      beginResize: () => {
        dragWidth.current = width;
      },
      endResize: () => {
        dragWidth.current = null;
      },
      resize: (size) => {
        const extent = dragWidth.current ?? width;
        if (extent <= 0) return;
        const minimum = Math.min(PANEL_RESIZE_HANDLE_THICKNESS, extent / 2);
        const next = clampPanelSize(size, minimum, extent - minimum);
        // The shared panel gesture applies live geometry immediately, just as
        // Tokens does. An extra RAF here delays layout behind the pointer.
        editor?.layoutOwner.resizePair('main', 'side', next / extent);
      },
    },
    meta: { minSize, maxSize },
  };
}
