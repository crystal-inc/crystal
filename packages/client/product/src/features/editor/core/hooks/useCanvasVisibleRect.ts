import { useMemo } from 'react';
import { useCanvasViewportSizeStore } from '../stores/canvasViewportSize';

/** The visible canvas hole in CSS pixels, including the unmeasured-frame fallback. */
export function useCanvasVisibleRect() {
  const width = useCanvasViewportSizeStore((state) => state.width);
  const height = useCanvasViewportSizeStore((state) => state.height);
  const visible = useCanvasViewportSizeStore((state) => state.visible);
  return useMemo(
    () =>
      visible.width > 0 && visible.height > 0
        ? visible
        : { x: 0, y: 0, width, height },
    [width, height, visible],
  );
}
