import { splitEditorWidth } from '@/features/editor/core/editor-space/splitEditorWidth';
import { useEffect, useRef, type RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

const EMPTY_RECT = { x: 0, y: 0, width: 0, height: 0 };

/**
 * Publish the work surface's box, twice over: as the user sees it, and as the
 * shell laid it out.
 *
 * `dockedLeadingInset` is the width a space docked at the row's leading edge has
 * taken out of this frame — 0 when nothing is docked. It is what separates the
 * two rects: the visible one is measured, and the reserved one is that
 * measurement with the docked share given back, because a space that opens
 * beside the canvas covers part of it without moving what is drawn there.
 *
 * The measurement is re-subscribed per inset rather than read out of a ref: a
 * ref would have to be written while rendering, which is the one way to hold a
 * value React will not let this hook hold. Re-subscribing costs one observer
 * swap on a panel toggle and buys a publication that cannot lag its own share.
 *
 * The rect is cleared on unmount ONLY, so a toggle never publishes an empty
 * canvas on its way to the new one.
 */
export function usePublishCanvasViewportRect(
  dockedLeadingInset: number,
): RefObject<HTMLDivElement | null> {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const editor = useEditorSpace();
  const session = useOptionalCanvasSession();
  const split = editor?.side !== null && editor?.side !== undefined;
  const publishWorkArea = editor?.publishWorkArea;

  useMountEffect(() => () => {
    if (!session || session.binding.isCurrent())
      useCanvasViewportSizeStore.getState().setVisible(EMPTY_RECT, EMPTY_RECT);
  });

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    const publish = (): void => {
      if (session && !session.binding.isCurrent()) return;
      const { x, y, width, height } = surface.getBoundingClientRect();
      publishWorkArea?.({ x, y, width, height });
      const sideWidth = split ? splitEditorWidth(width).side : 0;
      useCanvasViewportSizeStore.getState().setVisible(
        { x, y, width: width - sideWidth, height },
        {
          x: x - dockedLeadingInset,
          y,
          width: width + dockedLeadingInset - sideWidth,
          height,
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
  }, [dockedLeadingInset, split, publishWorkArea, session]);

  return surfaceRef;
}
