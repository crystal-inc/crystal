/**
 * The renderer → TS OFFSCREEN EXPORT channel (X2 — Phase-7 export).
 *
 * render-core's `export_node` wasm export (`wasm_api.rs`) renders a node's
 * subtree to an offscreen Skia surface at `scale`× its world visual bounds and
 * encodes it as PNG or JPEG. This channel is the typed TS seam over that FFI —
 * the thing apps/web's Export button + the SDK `exportNode` façade call to get
 * the encoded bytes back.
 *
 * It mirrors {@link ReadbackChannel}'s wasm-boundary convention exactly:
 *   - `_export_node(id, scale, format, quality)` SERIALIZES the encoded bytes into
 *     a static return buffer and returns its pointer;
 *   - `_export_node_len()` reports that buffer's byte length — read AFTER the
 *     serialize (order contract);
 *   - `_export_node_bounds_{x,y,w,h}()` report the exact world visual bounds
 *     paired with that successful serialization;
 *   - the bytes are copied off `HEAPU8` before returning (the heap can be
 *     detached/grown, and the static buffer is overwritten by the next call).
 *
 * SVG export is a SEPARATE pure-engine serialization path (X1 —
 * `@repo/engine/svg-export`), not a raster; PDF is unavailable in v1 (the web
 * Skia build lacks the `pdf` feature). This channel is ONLY the PNG/JPG raster
 * half.
 *
 * MAIN-THREAD: the wasm call is synchronous (render-core wraps a main-thread
 * WebGL2 context), so this returns the bytes inline. The async `Promise` façade —
 * which keeps the Export UI's `await` ergonomics AND makes a future
 * OffscreenCanvas/worker move transparent — lives one layer up
 * (`RenderCoreCanvasEngine.exportNode` / the SDK façade), not here.
 */

/**
 * Resolves a string node id to the interned numeric id render-core's wasm exports
 * take. The delta serializer (`DeltaSerializerV2.internedId`) owns this intern
 * table, so callers bind this to `serializer.internedId.bind(...)`. Returns
 * `undefined` when the id was never interned or has been retired — the channel
 * degrades to `null` (never a bogus zero-byte "image").
 */
export type ExportNodeIdResolver = (nodeId: string) => number | undefined;

/** The raster formats X2 supports. SVG is X1 (a string, separate path); PDF is a
 * documented v1 gap (`unavailable`). */
export type ExportFormat = 'png' | 'jpg';

/**
 * The FFI format code as it crosses the wasm boundary — MUST match render-core's
 * `EXPORT_FORMAT_PNG` / `EXPORT_FORMAT_JPEG` in `render/engine/export.rs`. A drift
 * here silently exports the wrong format, so the map is the single TS-side source
 * of truth pinned by the channel test.
 */
export const EXPORT_FORMAT_CODE: Readonly<Record<ExportFormat, number>> = {
  png: 0,
  jpg: 1,
};

/** JPEG quality when the caller doesn't specify one (the mainstream tool's default). PNG
 * ignores quality (lossless). */
export const DEFAULT_JPEG_QUALITY = 90;

export interface ExportNodeOptions {
  /** Device scale — `1`, `2`, `0.5`, … The offscreen surface is `bounds × scale`. */
  scale: number;
  format: ExportFormat;
  /** JPEG quality `1..=100` (render-core clamps); ignored for PNG. */
  quality?: number;
  /** True clips to the root bounds; false includes overlapping subtree content. */
  contentsOnly?: boolean;
}

export interface ExportChannel {
  /**
   * Render node `nodeId`'s subtree offscreen at `opts.scale`× its world visual
   * bounds and return the encoded PNG/JPEG bytes. SYNC on the wasm host (a
   * main-thread WebGL2 export reads inline); a `Promise` on the native host
   * (the Tauri Metal `export_node` crosses an async IPC boundary). Consumers
   * `await` the result to cover both. Returns `null` — never a
   * truncated/placeholder image — when the id was never interned / has been
   * retired, the scale is non-positive, or render-core produced an empty buffer
   * (unknown id / over-cap size / alloc failure); the caller reports that as a
   * failed export.
   */
  exportNode(
    nodeId: string,
    opts: ExportNodeOptions,
  ): Uint8Array | null | Promise<Uint8Array | null>;
}

/**
 * The SYNC subset of {@link ExportChannel} — the wasm host's export reads inline
 * (main-thread WebGL2), so `createRenderCoreExportChannel` / the stub return
 * exactly `Uint8Array | null`. Assignable to {@link ExportChannel} (a sync return
 * satisfies the sync-or-async union), so `getExportChannel` hands either shape to
 * the active-channel seam; a unit test holding a wasm channel keeps the narrow
 * type and never needs to `await`.
 */
export interface SyncExportChannel {
  exportNode(nodeId: string, opts: ExportNodeOptions): Uint8Array | null;
  /** Bytes plus exact Rust-computed world bounds from the same wasm export. */
  exportNodeWithBounds(nodeId: string, opts: ExportNodeOptions): RenderCoreExportResult | null;
}

export interface RenderCoreExportBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RenderCoreExportResult {
  readonly bytes: Uint8Array;
  readonly worldBounds: RenderCoreExportBounds;
}

/** Wasm exports the export channel reaches (leading-underscore C ABI fns). */
export interface RenderCoreExportExports {
  /**
   * Render node `id`'s subtree at `scale`× its world visual bounds, encode it
   * (`format` 0 = PNG, 1 = JPEG @ `quality`), stash the bytes into a static
   * buffer, and return its pointer. Pair with `_export_node_len` (call AFTER).
   */
  _export_node(id: number, scale: number, format: number, quality: number, contentsOnly: number): number;
  /** Byte length of the last `_export_node` buffer (call AFTER it). */
  _export_node_len(): number;
  /** Exact bounds paired with the last successful `_export_node` call. */
  _export_node_bounds_x(): number;
  _export_node_bounds_y(): number;
  _export_node_bounds_w(): number;
  _export_node_bounds_h(): number;
  HEAPU8: Uint8Array;
}

/**
 * The async native-host export primitive — the Tauri/Metal counterpart of
 * {@link RenderCoreExportExports}. Takes the SAME interned numeric id + FFI
 * format code, but returns a `Promise` (the `export_node` IPC round-trip has no
 * shared heap to read a pointer from). The native host (`tauriRenderCoreHost`)
 * provides this; `getExportChannel` builds an async {@link ExportChannel} over it.
 */
export interface RenderCoreAsyncExport {
  exportNode(
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: boolean,
  ): Promise<Uint8Array | null>;
}

/**
 * The real {@link ExportChannel} over a render-core wasm module. `idResolver`
 * maps string node ids to the interned numeric ids the wasm exports take.
 */
export function createRenderCoreExportChannel(
  mod: RenderCoreExportExports,
  idResolver: ExportNodeIdResolver,
): SyncExportChannel {
  const channel: SyncExportChannel = {
    exportNode(nodeId: string, opts: ExportNodeOptions): Uint8Array | null {
      return channel.exportNodeWithBounds(nodeId, opts)?.bytes ?? null;
    },
    exportNodeWithBounds(nodeId: string, opts: ExportNodeOptions): RenderCoreExportResult | null {
      const id = idResolver(nodeId);
      if (id === undefined) return null;
      if (!(opts.scale > 0)) return null;

      const code = EXPORT_FORMAT_CODE[opts.format];
      const quality = Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY);

      try {
        // ORDER CONTRACT (render-core `wasm_api.rs`): `_export_node` SERIALIZES the
        // encoded bytes into the static buffer and returns its pointer;
        // `_export_node_len` reports the length of THAT serialize — it MUST be read
        // AFTER. Reading it first returns the PREVIOUS export's length (mirrors the
        // text-snapshot / sample-pixels order bug).
        const ptr = mod._export_node(id, opts.scale, code, quality, (opts.contentsOnly ?? true) ? 1 : 0);
        const len = mod._export_node_len();
        if (ptr === 0 || len === 0) return null;

        // Copy the bytes off the heap before returning — `HEAPU8.buffer` can be
        // detached/grown by a later wasm call, and the static return buffer is
        // overwritten by the next `export_node` call. `.slice` copies into a fresh
        // ArrayBuffer the caller owns.
        const worldBounds = {
          x: mod._export_node_bounds_x(),
          y: mod._export_node_bounds_y(),
          width: mod._export_node_bounds_w(),
          height: mod._export_node_bounds_h(),
        };
        if (
          !Object.values(worldBounds).every(Number.isFinite) ||
          worldBounds.width <= 0 ||
          worldBounds.height <= 0
        ) return null;
        return {
          bytes: mod.HEAPU8.slice(ptr, ptr + len),
          worldBounds,
        };
      } catch {
        // A wasm trap in `_export_node` (OOM / abort) degrades to "unavailable",
        // never a throw that escapes as an unhandled rejection (the export op is
        // called as `void runExport(...)`). Symmetric with the async channel.
        return null;
      }
    },
  };
  return channel;
}

/**
 * The async {@link ExportChannel} over a NATIVE (Tauri/Metal) host. Same
 * intern-table `idResolver` and null-contract as the sync channel, but the
 * encoded bytes come back over the `export_node` IPC round-trip as a `Promise`.
 * NEVER rejects — a dead host / IPC failure resolves to `null` so the export op
 * reports "unavailable" instead of surfacing an unhandled rejection.
 */
export function createAsyncRenderCoreExportChannel(
  host: RenderCoreAsyncExport,
  idResolver: ExportNodeIdResolver,
): ExportChannel {
  return {
    async exportNode(nodeId: string, opts: ExportNodeOptions): Promise<Uint8Array | null> {
      const id = idResolver(nodeId);
      if (id === undefined) return null;
      if (!(opts.scale > 0)) return null;

      const code = EXPORT_FORMAT_CODE[opts.format];
      const quality = Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY);
      try {
        const bytes = await host.exportNode(id, opts.scale, code, quality, opts.contentsOnly ?? true);
        // Page-switch race guard: if the node's interned id changed during the
        // IPC round-trip (a page switch re-seeded the id space via a fresh
        // serializer + BULK), the returned bytes may belong to a DIFFERENT node
        // in the new mirror — discard rather than save the wrong node. The wasm
        // path is synchronous, so it can't hit this window.
        if (idResolver(nodeId) !== id) return null;
        return bytes && bytes.length > 0 ? bytes : null;
      } catch {
        // Dead host / IPC failure → "unavailable", never a thrown export.
        return null;
      }
    },
  };
}

/**
 * Stub {@link ExportChannel} for callers that don't have a render-core module yet
 * (e.g. the PixiJS fallback, or before the engine is attached). Every export
 * returns `null` so a consumer degrades to "export unavailable" rather than
 * silently downloading nothing.
 */
export function createStubExportChannel(): SyncExportChannel {
  return {
    exportNode(): Uint8Array | null {
      return null;
    },
    exportNodeWithBounds(): RenderCoreExportResult | null {
      return null;
    },
  };
}
