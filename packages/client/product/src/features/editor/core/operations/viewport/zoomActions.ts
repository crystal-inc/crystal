import { nextZoomLevel, zoomViewportToPoint } from '@repo/engine/geometry';
import { focusNodes } from '@/features/editor/core/operations/interactive';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import type { CanvasStateBinding } from '../../engine/canvasStateBinding';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

function zoomTo(targetScale: number, binding?: CanvasStateBinding): void {
  if (binding && !binding.isCurrent()) return;
  const store = binding?.state.viewport ?? useViewportStore;
  const viewport = store.getState();
  // Anchor on the centre of what the user can see: the surface spans the window,
  // so its own centre sits off-centre in the gap between the panels.
  const visible = getCanvasVisibleRect(binding?.state.viewportSize);
  if (visible.width === 0 || visible.height === 0) return;
  store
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

export function zoomIn(binding?: CanvasStateBinding): void {
  zoomTo(
    nextZoomLevel(
      (binding?.state.viewport ?? useViewportStore).getState().scale,
      1,
    ),
    binding,
  );
}

export function zoomOut(binding?: CanvasStateBinding): void {
  zoomTo(
    nextZoomLevel(
      (binding?.state.viewport ?? useViewportStore).getState().scale,
      -1,
    ),
    binding,
  );
}

export function zoomTo100(binding?: CanvasStateBinding): void {
  zoomTo(1, binding);
}

export function fitCanvas(): void {
  focusNodes([...useSceneStore.getState().getRootIds()]);
}

export function fitSelection(): void {
  focusNodes([
    ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
  ]);
}
