import { splitEditorWidth } from '@/features/editor/core/editor-space/splitEditorWidth';
import { useCallback, type RefCallback } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

const EMPTY_RECT = { x: 0, y: 0, width: 0, height: 0 };
/** Observe the entire work area; camera opening and reserved geometry use its shared partition. */
export function usePublishCanvasViewportRect(
  dockedLeadingInset: number,
): RefCallback<HTMLDivElement> {
  const editor = useEditorSpace();
  const session = useOptionalCanvasSession();
  const split = editor?.side !== null && editor?.side !== undefined;
  const publishWorkArea = editor?.publishWorkArea;
  const layoutOwner = editor?.layoutOwner;
  useMountEffect(() => () => {
    if (!session || session.binding.isCurrent())
      useCanvasViewportSizeStore.getState().setVisible(EMPTY_RECT, EMPTY_RECT);
  });
  // A callback ref reconnects only when shell inset/ownership changes. Divider
  // updates use the layout subscription, preserving the work area's observer.
  return useCallback(
    (surface) => {
      if (!surface) return;
      const publish = (): void => {
        if (session && !session.binding.isCurrent()) return;
        const { x, y, width, height } = surface.getBoundingClientRect();
        publishWorkArea?.({ x, y, width, height });
        const layout = layoutOwner?.getSnapshot();
        const sideWidth = split ? splitEditorWidth(width, layout).side : 0;
        const mainWidth = width - sideWidth;
        const maximized = split && layout?.maximizedPaneId === 'side';
        useCanvasViewportSizeStore.getState().setVisible(
          { x, y, width: mainWidth, height },
          {
            x: maximized ? x : x - dockedLeadingInset,
            y,
            width: maximized ? 0 : mainWidth + dockedLeadingInset,
            height,
          },
        );
      };
      const observer = new ResizeObserver(publish);
      observer.observe(surface);
      const unsubscribe = layoutOwner?.subscribe(publish);
      window.addEventListener('resize', publish);
      publish();
      return () => {
        observer.disconnect();
        unsubscribe?.();
        window.removeEventListener('resize', publish);
      };
    },
    [dockedLeadingInset, split, publishWorkArea, session, layoutOwner],
  );
}
