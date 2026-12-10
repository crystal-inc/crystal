import {
  fitBoundsToViewport,
  getUnionWorldBounds,
  type ViewportState,
} from '@repo/engine/geometry';
import {
  getVisibleContentBounds,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  getCanvasVisibleRect,
  type CanvasVisibleRect,
} from '@/features/editor/core/stores/canvasViewportSize';
import type { CanvasViewStatePorts } from '../../engine/canvasStateBinding';

/**
 * The camera a page opens through when this device has none saved for it: its
 * content fitted into the visible canvas, never magnified past 100% (a page
 * holding one small button opens at its real size), and an empty page with
 * its origin in the middle at 100%. Given `focus`, the nodes of it on the page
 * are framed instead of all its content.
 */
export function openingViewport(
  graph: SceneGraphLike | null,
  visible: CanvasVisibleRect,
  focus: readonly string[] = [],
): ViewportState {
  const bounds =
    graph === null
      ? null
      : (getUnionWorldBounds(
          graph,
          focus.filter((id) => graph.getNode(id) !== undefined),
        ) ?? getVisibleContentBounds(graph));
  if (bounds === null)
    return {
      x: visible.x + visible.width / 2,
      y: visible.y + visible.height / 2,
      scale: 1,
    };
  const fitted = fitBoundsToViewport(
    bounds,
    { width: visible.width, height: visible.height },
    { maxScale: 1 },
  );
  return { ...fitted, x: fitted.x + visible.x, y: fitted.y + visible.y };
}

/**
 * Open `graph`'s page through {@link openingViewport} once the canvas is
 * measured. A camera moved before then (the user, a navigation) is kept.
 * Returns the release of a wait still pending.
 */
export function frameOpeningView(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  graph: () => SceneGraphLike | null,
  focus?: readonly string[],
): () => void {
  const frame = (): boolean => {
    const visible = getCanvasVisibleRect(ports.viewportSize);
    if (visible.width === 0 || visible.height === 0) return false;
    ports.viewport
      .getState()
      .setViewport(openingViewport(graph(), visible, focus));
    return true;
  };
  ports.viewport.getState().resetViewport();
  if (frame()) return () => {};
  const unmeasured = ports.viewport.getState();
  const untouched = () => {
    const { x, y, scale } = ports.viewport.getState();
    return (
      x === unmeasured.x && y === unmeasured.y && scale === unmeasured.scale
    );
  };
  let release: (() => void) | null = ports.viewportSize.subscribe(() => {
    if (!untouched()) return stop();
    if (frame()) stop();
  });
  const stop = () => {
    release?.();
    release = null;
  };
  return stop;
}

/**
 * The one rule for the camera a page is shown through: the one this device
 * kept for it, or else its opening view ({@link frameOpeningView}, `focus`
 * framed when given). Returns the release of a framing still pending.
 */
export function showPageCamera(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  kept: ViewportState | undefined,
  graph: () => SceneGraphLike | null,
  focus?: readonly string[],
): () => void {
  if (
    kept &&
    Number.isFinite(kept.x) &&
    Number.isFinite(kept.y) &&
    Number.isFinite(kept.scale) &&
    kept.scale > 0
  ) {
    ports.viewport.getState().setViewport(kept);
    return () => {};
  }
  return frameOpeningView(ports, graph, focus);
}

/**
 * Move the canvas, animated, to {@link openingViewport} of the page it shows:
 * the first content on a page is framed as opening that page would frame it.
 * Nothing moves before the canvas is measured.
 */
export function revealOpeningView(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  graph: SceneGraphLike,
): void {
  const visible = getCanvasVisibleRect(ports.viewportSize);
  if (visible.width === 0 || visible.height === 0) return;
  ports.viewport.getState().animateTo(openingViewport(graph, visible));
}
