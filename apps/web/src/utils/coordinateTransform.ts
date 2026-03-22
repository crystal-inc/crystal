import { useViewportStore } from '@/store/viewport';

/**
 * Convert screen (client) coordinates to world coordinates,
 * accounting for viewport pan and zoom.
 */
export function getWorldPoint(
  clientX: number,
  clientY: number,
  canvasRect: DOMRect,
): { x: number; y: number } {
  const viewport = useViewportStore.getState();
  return {
    x: (clientX - canvasRect.left - viewport.x) / viewport.scale,
    y: (clientY - canvasRect.top - viewport.y) / viewport.scale,
  };
}
