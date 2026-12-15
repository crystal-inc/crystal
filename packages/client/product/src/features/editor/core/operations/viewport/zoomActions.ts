import { nextZoomLevel, zoomViewportToPoint } from '@repo/engine/geometry';
import { getVisibleContentBounds } from '@repo/engine/scene';
import { focusNodes } from '@/features/editor/core/operations/interactive';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  mainCanvasViewState,
  type CanvasStateBinding,
} from '../../engine/canvasStateBinding';
import { mainCanvasSession } from '../../workspace/currentMainCanvasSession';
import type { CanvasSession } from '../../workspace/canvasSession';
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

/** Shift+1: frame what the page paints; hidden and clipped-away content does not count. */
export function fitCanvas(
  session: CanvasSession | undefined = mainCanvasSession.read()?.session,
): void {
  if (session && !session.binding.isCurrent()) return;
  const ports = session?.binding.state ?? mainCanvasViewState;
  focusNodes(
    [...ports.scene.getState().getRootIds()],
    ports,
    session,
    getVisibleContentBounds,
  );
}

/** Shift+2: frame the selected layers in full, hidden or clipped ones too. */
export function fitSelection(
  session: CanvasSession | undefined = mainCanvasSession.read()?.session,
): void {
  if (session && !session.binding.isCurrent()) return;
  const ports = session?.binding.state ?? mainCanvasViewState;
  focusNodes(
    [...sceneSelectionNodeIds(ports.selection.getState().selection)],
    ports,
    session,
  );
}
