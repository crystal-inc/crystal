import { fitBoundsToViewport, type ViewportState } from '@repo/engine/geometry';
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
 * its origin in the middle at 100%.
 */
export function openingViewport(
  graph: SceneGraphLike | null,
  visible: CanvasVisibleRect,
): ViewportState {
  const bounds = graph === null ? null : getVisibleContentBounds(graph);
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
 * A page's own camera, for one whose content is not simply to be fitted: what it
 * opens through, or what replaces `kept`, the camera it was left at. Null leaves
 * the page to the usual rule.
 */
export type PageFraming = (
  graph: SceneGraphLike,
  visible: CanvasVisibleRect,
  kept?: ViewportState,
) => ViewportState | null;

/**
 * Run `frame` once the canvas is measured, unless the camera moved before then
 * (the user, a navigation). Returns the release of a wait still pending.
 */
function onceMeasured(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  frame: (visible: CanvasVisibleRect) => void,
): () => void {
  const framed = (): boolean => {
    const visible = getCanvasVisibleRect(ports.viewportSize);
    if (visible.width === 0 || visible.height === 0) return false;
    frame(visible);
    return true;
  };
  if (framed()) return () => {};
  const unmeasured = ports.viewport.getState();
  const untouched = () => {
    const { x, y, scale } = ports.viewport.getState();
    return (
      x === unmeasured.x && y === unmeasured.y && scale === unmeasured.scale
    );
  };
  let release: (() => void) | null = ports.viewportSize.subscribe(() => {
    if (!untouched()) return stop();
    if (framed()) stop();
  });
  const stop = () => {
    release?.();
    release = null;
  };
  return stop;
}

/**
 * Open `graph`'s page through its own `framing`, or else {@link openingViewport},
 * once the canvas is measured. A camera moved before then (the user, a
 * navigation) is kept. Returns the release of a wait still pending.
 */
export function frameOpeningView(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  graph: () => SceneGraphLike | null,
  framing?: PageFraming,
): () => void {
  ports.viewport.getState().resetViewport();
  return onceMeasured(ports, (visible) => {
    const shown = graph();
    ports.viewport
      .getState()
      .setViewport(
        (shown && framing?.(shown, visible)) ?? openingViewport(shown, visible),
      );
  });
}

/**
 * The one rule for the camera a page is shown through: the one this device
 * kept for it, unless the page's own `framing` replaces it, or else its opening
 * view ({@link frameOpeningView}). Returns the release of a framing still pending.
 */
export function showPageCamera(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  kept: ViewportState | undefined,
  graph: () => SceneGraphLike | null,
  framing?: PageFraming,
): () => void {
  if (
    kept &&
    Number.isFinite(kept.x) &&
    Number.isFinite(kept.y) &&
    Number.isFinite(kept.scale) &&
    kept.scale > 0
  ) {
    ports.viewport.getState().setViewport(kept);
    if (!framing) return () => {};
    return onceMeasured(ports, (visible) => {
      const shown = graph();
      const own = shown && framing(shown, visible, kept);
      if (own) ports.viewport.getState().setViewport(own);
    });
  }
  return frameOpeningView(ports, graph, framing);
}

/**
 * Move the canvas, animated, to {@link openingViewport} of the page it shows:
 * the first content on a page is framed as opening that page would frame it.
 * With a `framing`, to the page's own camera, and nowhere when it has none.
 * Nothing moves before the canvas is measured.
 */
export function revealOpeningView(
  ports: Pick<CanvasViewStatePorts, 'viewport' | 'viewportSize'>,
  graph: SceneGraphLike,
  framing?: PageFraming,
): void {
  const visible = getCanvasVisibleRect(ports.viewportSize);
  if (visible.width === 0 || visible.height === 0) return;
  const target = framing
    ? framing(graph, visible)
    : openingViewport(graph, visible);
  if (target) ports.viewport.getState().animateTo(target);
}
