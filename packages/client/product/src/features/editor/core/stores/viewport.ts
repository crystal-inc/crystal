import { create } from 'zustand';
import { DEFAULT_VIEWPORT, type ViewportState } from '@repo/engine/geometry';
import type { ViewportMotion, ViewportUpdate } from '@repo/renderer';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

interface ViewportStore extends ViewportState {
  /**
   * Move the camera. A step relative to where it is (a scroll, a drag, a zoom
   * around a point) takes the function form and gets the exact camera, so
   * steps smaller than a device pixel add up.
   */
  setViewport: (update: ViewportUpdate, motion?: ViewportMotion) => void;
  /** Move the local coordinate origin while preserving the scene on screen. */
  rebaseOrigin: (dx: number, dy: number) => void;
  /** Read back a navigation command, including steps below one device pixel. */
  getNavigationCamera: () => ViewportState;
  /** Reproject a still camera without interrupting navigation. */
  refreshViewportDensity: () => void;
  resetViewport: () => void;
  animateTo: (target: ViewportState, durationMs?: number) => void;
  cancelAnimation: () => void;
}

/**
 * A zoom is over once no step has come for this long. A busy main thread
 * spaces the steps of one gesture by up to about 95 ms.
 */
const ZOOM_REST_MS = 100;

/**
 * The camera a view shows: whole device pixels. Between two of them every tile
 * of the canvas would be a blend of its neighbours, softer than the design.
 */
export function onDevicePixels({ x, y, scale }: ViewportState): ViewportState {
  const density = globalThis.devicePixelRatio || 1;
  // `+ 0` turns the -0 of a small negative offset into 0.
  const whole = (offset: number) => Math.round(offset * density) / density + 0;
  return { x: whole(x), y: whole(y), scale };
}

const sameCamera = (a: ViewportState, b: ViewportState) =>
  a.x === b.x && a.y === b.y && a.scale === b.scale;

/**
 * The owner of a canvas camera. Its state is the camera everything draws and
 * hit-tests with: on whole device pixels, except while a zoom is running, when
 * rounding would make the content tremble around the pointer. The exact camera
 * stays here, so the rounding is never more than half a device pixel and never
 * adds up over many small steps.
 */
export function createViewportStore(selection = useSelectionStore) {
  let exact: ViewportState = DEFAULT_VIEWPORT;
  let shown: ViewportState = DEFAULT_VIEWPORT;
  let zoomRest: ReturnType<typeof setTimeout> | null = null;
  let animFrameId: number | null = null;
  let animationOriginX = 0;
  let animationOriginY = 0;
  function cancelAnim() {
    animationOriginX = 0;
    animationOriginY = 0;
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
  }
  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

  return create<ViewportStore>((set, get) => {
    /** The camera without the rounding of the shown one. */
    const camera = (): ViewportState => {
      const { x, y, scale } = get();
      const current = { x, y, scale };
      return sameCamera(current, shown) ? exact : current;
    };
    const publish = (next: ViewportState, zooming: boolean) => {
      if (zoomRest !== null) clearTimeout(zoomRest);
      zoomRest = zooming ? setTimeout(rest, ZOOM_REST_MS) : null;
      exact = next;
      shown = zooming ? next : onDevicePixels(next);
      if (!sameCamera(get(), shown)) set(shown);
    };
    const rest = () => publish(camera(), false);

    return {
      ...DEFAULT_VIEWPORT,
      setViewport: (update, motion) => {
        cancelAnim();
        const prev = get();
        const from = camera();
        const { x, y, scale } =
          typeof update === 'function' ? update(from) : update;
        publish(
          { x: x ?? from.x, y: y ?? from.y, scale: scale ?? from.scale },
          motion === 'zooming',
        );
        // Any camera move, pan OR zoom, slides content under a stationary cursor
        // (a trackpad two-finger scroll, a wheel/pinch, or Cmd/Ctrl +/-), so the
        // hover set on the last pointermove is stale: the outline would cling to a
        // node the cursor no longer covers. Clear it here, the single choke point
        // every pan/zoom routes through; the next pointermove recomputes hover.
        // Only reach into the selection store when there's actually a hover to drop
        // (mirrors SelectionHandler's guard), so a pan/zoom STREAM does nothing after
        // the first frame; the reads above are O(1) ref lookups, no allocation.
        if (!sameCamera(get(), prev)) {
          const currentSelection = selection.getState();
          if (currentSelection.hoveredTarget !== null)
            currentSelection.setHovered(null);
        }
      },
      rebaseOrigin: (dx, dy) => {
        if (dx === 0 && dy === 0) return;
        // This is a coordinate change, not navigation: keep hover and any zoom
        // animation, including its target, in the same screen-space position.
        if (animFrameId !== null) {
          animationOriginX += dx;
          animationOriginY += dy;
        }
        const { x, y, scale } = camera();
        publish({ x: x + dx, y: y + dy, scale }, zoomRest !== null);
      },
      getNavigationCamera: () => ({ ...camera() }),
      refreshViewportDensity: () => {
        // A live zoom is already exact. Its existing rest timer or final
        // animation tick will snap using the density current at that point.
        if (zoomRest === null) rest();
      },
      resetViewport: () => {
        cancelAnim();
        publish(DEFAULT_VIEWPORT, false);
      },
      cancelAnimation: cancelAnim,
      animateTo: (target, durationMs = 200) => {
        cancelAnim();
        if (durationMs <= 0) {
          publish(target, false);
          return;
        }
        const start = performance.now();
        const from = camera();
        // tick publishes directly: going through `setViewport` would cancel
        // the animation on every frame.
        const tick = (now: number) => {
          const p = Math.max(0, Math.min(1, (now - start) / durationMs));
          const e = easeOutCubic(p);
          publish(
            {
              x: from.x + (target.x - from.x) * e + animationOriginX,
              y: from.y + (target.y - from.y) * e + animationOriginY,
              scale: from.scale + (target.scale - from.scale) * e,
            },
            p < 1 && target.scale !== from.scale,
          );
          animFrameId = p < 1 ? requestAnimationFrame(tick) : null;
        };
        animFrameId = requestAnimationFrame(tick);
      },
    };
  });
}

export const useViewportStore = createViewportStore();
