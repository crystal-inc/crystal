import { useStore } from 'zustand';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { CanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * The part of THIS canvas view's surface no chrome covers, in CSS px relative
 * to the surface — where an overlay pinned to the view's corner belongs.
 * `null` until the view has published one.
 */
export function useCanvasViewVisibleRect(): CanvasVisibleRect | null {
  const session = useCanvasSession();
  const visible = useStore(
    session.binding.state.viewportSize,
    (state) => state.visible,
  );
  return visible.width > 0 && visible.height > 0 ? visible : null;
}
