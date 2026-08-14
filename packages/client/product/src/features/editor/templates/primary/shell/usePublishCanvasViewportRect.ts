import { useRef, type RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

const EMPTY_RECT = { x: 0, y: 0, width: 0, height: 0 };

export function usePublishCanvasViewportRect(): RefObject<HTMLDivElement | null> {
  const surfaceRef = useRef<HTMLDivElement>(null);

  useMountEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    const publish = (): void => {
      const { x, y, width, height } = surface.getBoundingClientRect();
      useCanvasViewportSizeStore.getState().setVisible({
        x,
        y,
        width,
        height,
      });
    };

    const observer = new ResizeObserver(publish);
    observer.observe(surface);
    window.addEventListener('resize', publish);
    publish();

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publish);
      useCanvasViewportSizeStore.getState().setVisible(EMPTY_RECT);
    };
  });

  return surfaceRef;
}
