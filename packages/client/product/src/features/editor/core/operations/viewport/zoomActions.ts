import { nextZoomLevel, zoomViewportToPoint } from '@repo/engine/geometry';
import { focusNodes } from '@/features/editor/core/operations/interactive';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

function zoomTo(targetScale: number): void {
  const viewport = useViewportStore.getState();
  const { width, height } = useCanvasViewportSizeStore.getState();
  if (width === 0 || height === 0) return;
  useViewportStore
    .getState()
    .setViewport(
      zoomViewportToPoint(viewport, width / 2, height / 2, targetScale),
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
  focusNodes([...useSelectionStore.getState().selectedIds]);
}
