import { useRef } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  PANEL_RESIZE_HANDLE_THICKNESS,
  type PanelContextValue,
} from '@/shared/panel';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { splitEditorWidth } from '../editor-space/splitEditorWidth';
/** Adapt the shared panel gesture to the editor's resource-independent partition. */
export function useCanvasSplitResize(width: number): PanelContextValue {
  const editor = useEditorSpace();
  const dragWidth = useRef<number | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const frame = useRef<number | null>(null);
  const flush = () => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    frame.current = null;
    const apply = pending.current;
    pending.current = null;
    apply?.();
  };
  useMountEffect(() => () => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    frame.current = null;
    pending.current = null;
  });
  const minSize = Math.min(PANEL_RESIZE_HANDLE_THICKNESS, width / 2);
  const maxSize = Math.max(minSize, width - minSize);
  return {
    state: {
      collapsed: false,
      size: splitEditorWidth(width, editor?.layout).side,
      side: 'right',
      offset: 0,
      topOffset: 0,
    },
    actions: {
      toggle: () => {},
      beginResize: () => {
        dragWidth.current = width;
      },
      endResize: () => {
        flush();
        dragWidth.current = null;
      },
      resize: (size) => {
        const extent = dragWidth.current ?? width;
        if (extent <= 0) return;
        const minimum = Math.min(PANEL_RESIZE_HANDLE_THICKNESS, extent / 2);
        const next = Math.min(extent - minimum, Math.max(minimum, size));
        if (dragWidth.current === null) {
          editor?.layoutOwner.resizePair('main', 'side', next / extent);
          return;
        }
        pending.current = () =>
          editor?.layoutOwner.resizePair('main', 'side', next / extent);
        if (frame.current === null)
          frame.current = window.requestAnimationFrame(flush);
      },
    },
    meta: { minSize, maxSize },
  };
}
