import type { Bounds } from '@repo/engine/geometry';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import type {
  FocusBoundsOptions,
  WorkspaceControls,
} from '@repo/workspace/surface';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * Session-state mutators surfaced to plugins. Today only `focusBounds`;
 * future additions (setSelection, setActivePage, …) live here.
 */
export const workspaceControls: WorkspaceControls = {
  focusBounds(bounds: Bounds, options?: FocusBoundsOptions): void {
    // The visible rect, not the surface — see `focusNodes`.
    const visible = getCanvasVisibleRect();
    if (visible.width === 0 || visible.height === 0) return;
    const target = fitBoundsToViewport(
      bounds,
      { width: visible.width, height: visible.height },
      options,
    );
    useViewportStore
      .getState()
      .animateTo(
        { ...target, x: target.x + visible.x, y: target.y + visible.y },
        options?.durationMs,
      );
  },
};
