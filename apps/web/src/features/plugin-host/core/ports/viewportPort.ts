import type { Bounds } from '@repo/engine/geometry';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import type { ViewportPort, ViewportState } from '@glaze/universal-plugin/session';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * The apps/web VIEWPORT port (R5b): the SDK's neutral `createViewport` capability
 * drives this over the viewport store + `WorkspaceControls.focusBounds` +
 * `reads.getRenderedBounds`. `figma.viewport.center` / `.zoom` /
 * `.scrollAndZoomIntoView(nodes)` land here.
 *
 * The engine viewport store is a screen-space PAN + scale (`{ x, y, scale }`,
 * `screenToWorld = (client - x) / scale`), whereas a plugin's `viewport.center`
 * is the WORLD point at the canvas center. This port converts between the two
 * using the measured canvas size (the inverse of `screenToWorld` at the center
 * pixel), so `center` / `zoom` read + write the value a figma plugin expects.
 * `zoom` writes preserve the current center (figma semantics).
 */

/** The world point at the canvas center (inverse of `screenToWorld(w/2, h/2)`). */
function readViewport(): ViewportState {
  const { x, y, scale } = useViewportStore.getState();
  const { width, height } = useCanvasViewportSizeStore.getState();
  return { x: (width / 2 - x) / scale, y: (height / 2 - y) / scale, zoom: scale };
}

/** Union of a set of world-space AABBs, or `null` when empty. */
function unionBounds(list: readonly Bounds[]): Bounds | null {
  if (list.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of list) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function createViewportPort(surface: WorkspaceSurface): ViewportPort {
  return {
    getViewport: () => readViewport(),

    setCenter(cx, cy) {
      const { scale } = useViewportStore.getState();
      const { width, height } = useCanvasViewportSizeStore.getState();
      useViewportStore.getState().setViewport({ x: width / 2 - cx * scale, y: height / 2 - cy * scale });
    },

    setZoom(zoom) {
      // Keep the current world center fixed while zooming (figma's `viewport.zoom = z`).
      const center = readViewport();
      const { width, height } = useCanvasViewportSizeStore.getState();
      useViewportStore.getState().setViewport({
        scale: zoom,
        x: width / 2 - center.x * zoom,
        y: height / 2 - center.y * zoom,
      });
    },

    focusBounds(nodeIds) {
      // The port method is sync (void); the rendered-bounds reads are async, so
      // fire-and-forget — matching figma's non-awaited `scrollAndZoomIntoView`. The
      // `nodeIds` are plain strings; the engine's `NodeId` is a string alias, so
      // no cast is needed. A rejected read surfaces via `.catch` (never-silent).
      void (async () => {
        const resolved: Bounds[] = [];
        for (const id of nodeIds) {
          const b = await surface.reads.getRenderedBounds(id);
          if (b) resolved.push(b);
        }
        const union = unionBounds(resolved);
        if (union) surface.controls.focusBounds(union);
      })().catch((err: unknown) => {
        console.error('[plugin-host viewport] focusBounds failed', err);
      });
    },
  };
}
