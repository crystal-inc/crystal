import { nextZoomLevel, zoomViewportToPoint } from '@repo/engine/geometry';
import { focusNodes } from '@/features/editor/core/operations/interactive';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

function zoomTo(targetScale: number): void {
  const viewport = useViewportStore.getState();
  // Anchor on the centre of what the user can see: the surface spans the window,
  // so its own centre sits off-centre in the gap between the panels.
  const visible = getCanvasVisibleRect();
  if (visible.width === 0 || visible.height === 0) return;
  useViewportStore
    .getState()
    .setViewport(
      zoomViewportToPoint(
        viewport,
        visible.x + visible.width / 2,
        visible.y + visible.height / 2,
        targetScale,
      ),
    );
}

export function zoomIn(): void {
  zoomTo(nextZoomLevel(useViewportStore.getState().scale, 1));
}

export function zoomOut(): void {
  zoomTo(nextZoomLevel(useViewportStore.getState().scale, -1));
}

export function zoomTo100(): void {
  zoomTo(1);
}

export function fitCanvas(): void {
  focusNodes([...useSceneStore.getState().getRootIds()]);
}

export function fitSelection(): void {
  focusNodes([
    ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
  ]);
}
