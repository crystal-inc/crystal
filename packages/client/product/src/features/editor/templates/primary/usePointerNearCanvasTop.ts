import { useCallback, useState } from 'react';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell/metrics';

/** How far from the edge counts as near it: a little above, and further below. */
const ABOVE = 6;
const BELOW = 40;

/**
 * Whether the pointer is by the canvas's top edge, along the width of the
 * element `connect` is given. It only watches, so the canvas under it keeps its
 * pointer, and a press keeps the answer it started with: a drag up there is
 * about the canvas.
 */
export function usePointerNearCanvasTop() {
  const [near, setNear] = useState(false);
  const connect = useCallback((edge: HTMLElement | null) => {
    if (!edge) return;
    const follow = (event: PointerEvent) => {
      if (event.buttons !== 0) return;
      const fromEdge = event.clientY - APP_SHELL_BAR_HEIGHT;
      // Measured only up here: elsewhere a move must cost the canvas nothing.
      if (fromEdge < -ABOVE || fromEdge > BELOW) {
        setNear(false);
        return;
      }
      const { left, right } = edge.getBoundingClientRect();
      setNear(event.clientX >= left && event.clientX <= right);
    };
    const leave = () => setNear(false);
    const page = document.documentElement;
    window.addEventListener('pointermove', follow, { capture: true });
    page.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', follow, { capture: true });
      page.removeEventListener('pointerleave', leave);
    };
  }, []);
  return { near, connect };
}
