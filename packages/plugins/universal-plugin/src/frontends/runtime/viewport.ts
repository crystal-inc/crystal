import type { PluginViewport } from '../session/types';

/**
 * The R5 VIEWPORT capability (layer D, neutral). Wraps a host-injected
 * {@link ViewportPort} (R5b implements it over crystal's `WorkspaceControls.focusBounds`
 * + the viewport store + `reads.getViewport`) into the plugin-facing
 * {@link PluginViewport} the figma / penpot session façades read off `runtime.viewport`.
 *
 * `center`/`zoom` are exposed as get/set accessors so `figma.viewport.center = …`
 * / `penpot.viewport.zoom = …` write straight through the port; `scrollAndZoomIntoView`
 * hands node ids to the port's `focusBounds`, which resolves their world bounds
 * host-side (figma `scrollAndZoomIntoView(nodes)` / penpot `zoomIntoView(shapes)`).
 *
 * NEUTRAL by construction — no `@repo/*` import.
 */

/** A snapshot of the viewport: `x`/`y` are the CENTER point, `zoom` the scale (1 = 100%). */
export interface ViewportState {
  x: number;
  y: number;
  zoom: number;
}

/** The host port the viewport capability drives (R5b). */
export interface ViewportPort {
  getViewport(): ViewportState;
  setCenter(x: number, y: number): void;
  setZoom(zoom: number): void;
  /** Frame the given node ids on screen (host resolves their world bounds). */
  focusBounds(nodeIds: readonly string[]): void;
}

/** Build the neutral {@link PluginViewport} over a {@link ViewportPort}. */
export function createViewport(port: ViewportPort): PluginViewport {
  return {
    get center(): { x: number; y: number } {
      const v = port.getViewport();
      return { x: v.x, y: v.y };
    },
    set center(next: { x: number; y: number }) {
      port.setCenter(next.x, next.y);
    },
    get zoom(): number {
      return port.getViewport().zoom;
    },
    set zoom(next: number) {
      port.setZoom(next);
    },
    scrollAndZoomIntoView(ids: readonly string[]): void {
      port.focusBounds(ids);
    },
  };
}
