/**
 * THE RASTER-EXPORT CHANNEL SEAM (Phase-7 export, layer E).
 *
 * PNG/JPG export (X2) renders a node's subtree to an offscreen Skia surface via
 * render-core's `export_node` wasm export. That FFI takes the LIVE delta
 * serializer's INTERNED node id, and both the wasm module and the serializer are
 * held privately inside `RenderCoreCanvasEngine` (packages/renderer) — the engine
 * instance never escapes its mount closure. So, exactly like the text-layout
 * read-back (`@repo/renderer/render-core/activeTextLayoutSource`), apps/web reads
 * the raster channel through a module-level seam: the render-core engine registers
 * a real channel on init (bound to its private `mod` + `serializer.internedId`),
 * and the export op resolves it here.
 *
 * Until that engine-side registration lands (the raster half is a documented
 * follow-up — see the export spec's X2 "renderer binding" gap), `getActiveExportChannel()`
 * returns `null` and the export flow reports "raster export unavailable" rather
 * than downloading an empty/broken file (Rule 2: never-silent). SVG export (X1)
 * is a separate pure-engine path that does NOT go through this seam and works today.
 */

/** The raster formats X2 encodes. SVG is X1 (a string, separate path); PDF is a
 *  documented v1 gap. Kept structurally identical to render-core's `ExportFormat`
 *  (`@repo/renderer/render-core/ExportChannel`) so the engine-registered channel
 *  drops in without an adapter. */
export type RasterExportFormat = 'png' | 'jpg';

export interface RasterExportOptions {
  /** Device scale — `1`, `2`, `0.5`, … The offscreen surface is `bounds × scale`. */
  scale: number;
  format: RasterExportFormat;
  /** JPEG quality `1..=100` (render-core clamps); ignored for PNG. */
  quality?: number;
  contentsOnly?: boolean;
}

/**
 * Renders a node subtree offscreen and returns the encoded PNG/JPG bytes, or
 * `null` — never a truncated/placeholder image — when the node can't be exported
 * (unknown/retired id, non-positive scale, over-cap size, or no live renderer).
 * Structurally the same contract as render-core's `ExportChannel`: SYNC on the
 * wasm host (main-thread WebGL2), a `Promise` on the native (Tauri Metal) host
 * (the `export_node` IPC round-trip). Consumers `await` the result to cover both.
 */
export interface RasterExportChannel {
  exportNode(
    nodeId: string,
    opts: RasterExportOptions,
  ): Uint8Array | null | Promise<Uint8Array | null>;
}

let activeChannel: RasterExportChannel | null = null;

/**
 * Register the active raster-export channel (the render-core engine does this on
 * init, bound to its wasm module + interned-id resolver). Pass `null` to clear it
 * (engine destroy / PixiJS backend / before render-core attaches). Idempotent.
 */
export function setActiveExportChannel(channel: RasterExportChannel | null): void {
  activeChannel = channel;
}

/** The currently-registered raster-export channel, or `null` when no render-core
 *  engine has registered one (the export op then reports "unavailable"). */
export function getActiveExportChannel(): RasterExportChannel | null {
  return activeChannel;
}
