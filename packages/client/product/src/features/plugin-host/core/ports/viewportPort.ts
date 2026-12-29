import type { Bounds } from '@repo/engine/geometry';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import type {
  ViewportPort,
  ViewportState,
} from '@crystal/universal-plugin/session';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';

/**
 * The product viewport port: the SDK's neutral `createViewport` capability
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

/**
 * The centre of the canvas as seen, in surface coordinates. The surface spans the
 * window, so its geometric centre sits off-centre in the gap the panels leave,
 * and a plugin's "viewport centre" means what the user is looking at.
 */
function visibleCenter(): { cx: number; cy: number } {
  const visible = getCanvasVisibleRect();
  return {
    cx: visible.x + visible.width / 2,
    cy: visible.y + visible.height / 2,
  };
}

/** The world point at the canvas center (inverse of `screenToWorld(cx, cy)`). */
function readViewport(): ViewportState {
  // Plugins animate by reading their previous center and adding a delta.
  // Reading the rounded drawing position would lose every subpixel step.
  const { x, y, scale } = useViewportStore.getState().getNavigationCamera();
  const { cx, cy } = visibleCenter();
  return { x: (cx - x) / scale, y: (cy - y) / scale, zoom: scale };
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

    setCenter(worldX, worldY) {
      const { scale } = useViewportStore.getState();
      const { cx, cy } = visibleCenter();
      useViewportStore
        .getState()
        .setViewport({ x: cx - worldX * scale, y: cy - worldY * scale });
    },

    setZoom(zoom) {
      // Keep the current world center fixed while zooming (figma's `viewport.zoom = z`).
      const { cx, cy } = visibleCenter();
      useViewportStore.getState().setViewport(({ x, y, scale }) => ({
        scale: zoom,
        x: cx - ((cx - x) / scale) * zoom,
        y: cy - ((cy - y) / scale) * zoom,
      }));
    },

    focusBounds(nodeIds) {
      // The port method is sync (void); the rendered-bounds reads are async, so
      // fire-and-forget, matching figma's non-awaited `scrollAndZoomIntoView`. The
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
