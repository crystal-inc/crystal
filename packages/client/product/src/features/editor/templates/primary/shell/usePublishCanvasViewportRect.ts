import { workSurfacePanes } from '@/features/editor/core/editor-space/workSurfacePanes';
import { usePageHeader } from '@/features/editor/core/hooks/useEditorChrome';
import { useCallback, type RefCallback } from 'react';
import type { MotionValue } from 'framer-motion';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

const EMPTY_RECT = { x: 0, y: 0, width: 0, height: 0 };
/** Observe the entire work area; camera opening and reserved geometry use its shared partition. */
export function usePublishCanvasViewportRect(
  dockedLeadingInset: number | MotionValue<number>,
): RefCallback<HTMLDivElement> {
  const editor = useEditorSpace();
  const { paneInsets } = usePageHeader();
  const session = useOptionalCanvasSession();
  const publishWorkArea = editor?.publishWorkArea;
  useMountEffect(() => () => {
    if (!session || session.binding.isCurrent())
      useCanvasViewportSizeStore.getState().setVisible(EMPTY_RECT, EMPTY_RECT);
  });
  // A callback ref reconnects only when the shell's insets or ownership change.
  return useCallback(
    (surface) => {
      if (!surface) return;
      const publish = (): void => {
        if (session && !session.binding.isCurrent()) return;
        const { x, y, width, height } = surface.getBoundingClientRect();
        publishWorkArea?.({ x, y, width, height });
        // Main's pane is what the container's header row leaves of the work
        // area; the camera centres and fits in that pane, not the whole area.
        const pane = workSurfacePanes(width, height, paneInsets).main;
        const mainX = x + pane.left;
        const mainY = y + pane.top;
        const leadingInset =
          typeof dockedLeadingInset === 'number'
            ? dockedLeadingInset
            : dockedLeadingInset.get();
        useCanvasViewportSizeStore.getState().setVisible(
          { x: mainX, y: mainY, width: pane.width, height: pane.height },
          {
            x: mainX - leadingInset,
            y: mainY,
            width: pane.width + leadingInset,
            height: pane.height,
          },
        );
      };
      const observer = new ResizeObserver(publish);
      observer.observe(surface);
      window.addEventListener('resize', publish);
      publish();
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', publish);
      };
    },
    [dockedLeadingInset, paneInsets, publishWorkArea, session],
  );
}
