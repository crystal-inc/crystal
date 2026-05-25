import type { Bounds } from '@repo/engine/geometry';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import type { FocusBoundsOptions, SnapshotOptions, WorkspaceControls } from '@repo/workspace/surface';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { captureNodeSnapshot } from '@/features/editor/core/engine/snapshot';

/**
 * Session-state mutators surfaced to plugins. Today `focusBounds` + `snapshot`;
 * future additions (setSelection, setActivePage, …) live here.
 */
export const workspaceControls: WorkspaceControls = {
  focusBounds(bounds: Bounds, options?: FocusBoundsOptions): void {
    const { width, height } = useCanvasViewportSizeStore.getState();
    if (width === 0 || height === 0) return;
    const target = fitBoundsToViewport(bounds, { width, height }, options);
    useViewportStore.getState().animateTo(target, options?.durationMs);
  },
  snapshot(nodeId: string, options?: SnapshotOptions): Promise<string | null> {
    return captureNodeSnapshot(nodeId, options);
  },
};
