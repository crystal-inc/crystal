/**
 * The render-core export channel seam.
 *
 * PNG/JPG raster export and vector PDF export both render a
 * node's subtree via render-core's `export_node` / `export_node_pdf` FFI. Those
 * FFIs take the LIVE delta serializer's INTERNED node id, and both the wasm module
 * and the serializer are held privately inside `RenderCoreCanvasEngine`
 * (packages/renderer) — the engine instance never escapes its mount closure. So,
 * exactly like the text-layout read-back
 * (`@repo/renderer/render-core/readback/activeTextLayoutSource`), the product reads the export
 * channel through a module-level seam: the render-core engine registers a real
 * channel on init (bound to its private `mod` + `serializer.internedId`), and the
 * export op resolves it here.
 *
 * Before the render-core engine registers, `getActiveExportChannel()` returns
 * `null` and the export
 * flow reports "export unavailable" rather than downloading an empty/broken file
 * (Rule 2: never-silent). SVG export (X1) is a separate pure-engine path that does
 * NOT go through this seam and works today.
 */

import type { ExportResourceLimits, ExportResult } from '@repo/engine/export';

/** The render-core export formats: PNG/JPG raster and vector PDF.
 *  SVG is X1 (a string, separate path). Kept structurally identical to
 *  render-core's `ExportFormat` (`@repo/renderer/render-core/readback/ExportChannel`) so the
 *  engine-registered channel drops in without an adapter. */
export type RasterExportFormat = 'png' | 'jpg' | 'pdf';

export interface RasterExportOptions {
  /** Device scale — `1`, `2`, `0.5`, … The offscreen surface is `bounds × scale`. */
  scale: number;
  format: RasterExportFormat;
  /** JPEG quality `1..=100` (render-core clamps); ignored for PNG. */
  quality?: number;
  contentsOnly?: boolean;
  /** World/CSS visual bounds — feeds the channel's pre-allocation pixel-budget check. */
  bounds?: { readonly width: number; readonly height: number };
  /** Declared resource ceilings; absent → unbounded on that axis. */
  limits?: ExportResourceLimits;
  /** Cooperative cancellation seam; absent → not cancellable. */
  signal?: AbortSignal;
}

/**
 * Renders a node subtree offscreen and returns a typed {@link ExportResult} — a
 * faithful `{ ok: true, bytes, report }` or a never-silent `{ ok: false, error }`
 * (unknown/retired id, over-budget size, cancellation, or a dead renderer). NEVER
 * a truncated/placeholder image. The engine-registered channel (render-core's
 * `ExportChannel`) always resolves ASYNCHRONOUSLY — a wasm export is a budgeted
 * job stepped across frames, a native export an IPC round-trip. The union keeps
 * the seam open to a synchronous registrant (a test double, a future in-process
 * exporter); consumers `await` and never care which they got.
 */
export interface RasterExportChannel {
  exportNode(
    nodeId: string,
    opts: RasterExportOptions,
  ): ExportResult | Promise<ExportResult>;
}

let activeChannel: RasterExportChannel | null = null;

/**
 * Register the active raster-export channel (the render-core engine does this on
 * init, bound to its wasm module + interned-id resolver). Pass `null` to clear it
 * on engine destroy or before a replacement attaches. Idempotent.
 */
export function setActiveExportChannel(channel: RasterExportChannel | null): void {
  activeChannel = channel;
}

/** The currently-registered raster-export channel, or `null` when no render-core
 *  engine has registered one (the export op then reports "unavailable"). */
export function getActiveExportChannel(): RasterExportChannel | null {
  return activeChannel;
}
