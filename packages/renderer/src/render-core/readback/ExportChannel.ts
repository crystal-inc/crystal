/**
 * The renderer → TS OFFSCREEN EXPORT channel (X2 — Phase-7 export).
 *
 * render-core's `export_node` wasm export (`wasm_api.rs`) renders a node's
 * subtree to an offscreen Skia surface at `scale`× its world visual bounds and
 * encodes it as PNG or JPEG. This channel is the typed TS seam over that FFI —
 * the thing the product's Export button + the SDK `exportNode` façade call to get
 * the encoded bytes back.
 *
 * It mirrors {@link ReadbackChannel}'s wasm-boundary convention exactly:
 *   - `_export_node(id, scale, format, quality)` SERIALIZES the encoded bytes into
 *     a static return buffer and returns its pointer;
 *   - `_export_node_len()` reports that buffer's byte length — read AFTER the
 *     serialize (order contract);
 *   - the bytes are copied off `HEAPU8` before returning (the heap can be
 *     detached/grown, and the static buffer is overwritten by the next call).
 *
 * SVG export is a SEPARATE pure-engine serialization path (X1 —
 * `@repo/engine/svg-export`), not a raster. PDF (Task 5.6) is a THIRD target with
 * its OWN FFI (`export_node_pdf` — vector, resolution-independent, so no
 * scale/format/quality), routed through the same `exportNode` seam; this channel
 * carries the PNG/JPG raster half AND the PDF vector half.
 *
 * MAIN-THREAD: the wasm call is synchronous (render-core wraps a main-thread
 * WebGL2 context), so this returns the result inline. The async `Promise` façade —
 * which keeps the Export UI's `await` ergonomics AND makes a future
 * OffscreenCanvas/worker move transparent — lives one layer up
 * (`RenderCoreCanvasEngine.exportNode` / the SDK façade), not here.
 *
 * ## Bounded + never-silent (Phase-5 Task 5.2)
 *
 * Every outcome is a typed {@link ExportResult} — a faithful `{ ok: true }` with an
 * honest (empty, raster bakes everything to pixels) {@link ExportReport}, or an
 * `{ ok: false }` carrying a typed {@link ExportError}. There is NO silent `null`:
 * an unknown id, a trap, an over-budget size, or a cancellation each name itself.
 *
 * Resource ceilings ride on the caller's {@link ExportNodeOptions.limits}:
 *   - **pixels** — checked BEFORE any allocation via `withinPixelBudget` (device
 *     px = `bounds × scale`). Over-limit returns `resource-limit(pixels)` WITHOUT
 *     calling wasm/native; the render-core 4096² cap stays a backstop.
 *   - **bytes** — a pre-alloc byte estimate is unreliable, so the encoded output
 *     is measured POST-bake; over-limit returns `resource-limit(bytes)`.
 *   - **time** + **cancellation** — an already-aborted signal returns `cancelled`
 *     before any work. On the ASYNC (native IPC) path the host reply is raced
 *     against the signal / `maxMs` → `cancelled` / `resource-limit(time)`. The
 *     SYNC (wasm) bake is a single non-preemptible blocking call: the signal is
 *     checked before it, but it cannot be interrupted mid-flight (see the TODO).
 */

import {
  exportError,
  exportOk,
  createExportReportBuilder,
  withinByteBudget,
  withinPixelBudget,
  type ExportPlan,
  type ExportReport,
  type ExportResourceLimits,
  type ExportResult,
} from '@repo/engine/export';

/**
 * Resolves a string node id to the interned numeric id render-core's wasm exports
 * take. The delta serializer (`DeltaSerializerV2.internedId`) owns this intern
 * table, so callers bind this to `serializer.internedId.bind(...)`. Returns
 * `undefined` when the id was never interned or has been retired — the channel
 * fails with a typed `failed` error (never a bogus zero-byte "image").
 */
export type ExportNodeIdResolver = (nodeId: string) => number | undefined;

/** The raster formats X2 supports — the pair `export_node` takes a format CODE for. */
export type RasterExportFormat = 'png' | 'jpg';

/** Every format this channel's `exportNode` accepts. SVG is X1 (a string, a
 * separate path). PDF (Task 5.6) is vector — a resolution-independent SECOND FFI
 * (`export_node_pdf`), NOT a raster format code, so it's in the union but NOT in
 * {@link EXPORT_FORMAT_CODE}. */
export type ExportFormat = RasterExportFormat | 'pdf';

/**
 * The FFI format code as it crosses the wasm boundary — MUST match render-core's
 * `EXPORT_FORMAT_PNG` / `EXPORT_FORMAT_JPEG` in `render/engine/export.rs`. A drift
 * here silently exports the wrong format, so the map is the single TS-side source
 * of truth pinned by the channel test. Keyed by {@link RasterExportFormat} only —
 * PDF crosses on its own FFI with no format code.
 */
export const EXPORT_FORMAT_CODE: Readonly<Record<RasterExportFormat, number>> = {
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
  /**
   * The exported subtree's world/CSS visual bounds — used ONLY for the
   * pre-allocation pixel-budget check (device px = `bounds × scale`). Absent → the
   * TS pixel ceiling isn't enforced (the render-core 4096² backstop still applies).
   */
  bounds?: { readonly width: number; readonly height: number };
  /** Declared resource ceilings; absent → unbounded on that axis. */
  limits?: ExportResourceLimits;
  /** Cooperative cancellation seam; absent → not cancellable. */
  signal?: AbortSignal;
}

/** A fixed offscreen camera/output region. `viewport` is world-to-screen. */
export interface ExportRegionOptions {
  viewport: { readonly x: number; readonly y: number; readonly scale: number };
  width: number;
  height: number;
  dpr: number;
  background: number;
  limits?: ExportResourceLimits;
  signal?: AbortSignal;
}

export interface ExportChannel {
  /**
   * Render node `nodeId`'s subtree offscreen at `opts.scale`× its world visual
   * bounds and return a typed {@link ExportResult}. SYNC on the wasm host (a
   * main-thread WebGL2 export reads inline); a `Promise` on the native host
   * (the Tauri Metal `export_node` crosses an async IPC boundary). Consumers
   * `await` the result to cover both. NEVER a silent `null`: an unknown /
   * retired id, a non-positive scale, an empty render-core buffer, or a trap all
   * surface as `{ ok: false, error: { kind: 'failed' } }`; an over-budget size as
   * `resource-limit`; an aborted signal as `cancelled`.
   */
  exportNode(
    nodeId: string,
    opts: ExportNodeOptions,
  ): ExportResult | Promise<ExportResult>;
  exportRegion?(opts: ExportRegionOptions): ExportResult | Promise<ExportResult>;
}

/**
 * The SYNC subset of {@link ExportChannel} — the wasm host's export reads inline
 * (main-thread WebGL2), so `createRenderCoreExportChannel` / the stub return
 * exactly {@link ExportResult}. Assignable to {@link ExportChannel} (a sync return
 * satisfies the sync-or-async union), so `getExportChannel` hands either shape to
 * the active-channel seam; a unit test holding a wasm channel keeps the narrow
 * type and never needs to `await`.
 */
export interface SyncExportChannel {
  exportNode(nodeId: string, opts: ExportNodeOptions): ExportResult;
  exportRegion(opts: ExportRegionOptions): ExportResult;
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
  /**
   * Bake the ordered scene roots through an explicit world-to-screen camera and
   * stash the encoded JPEG in its OWN static buffer (the region bake is opaque by
   * contract and preview-sized, so render-core fixes its format). Pair with
   * `_export_region_len` (call AFTER) — the region export deliberately does not
   * share `export_node`'s buffer, so its length never depends on an unrelated
   * call's ordering.
   */
  _export_region?(viewportX: number, viewportY: number, scale: number, width: number, height: number, dpr: number, background: number): number;
  /** Byte length of the last `_export_region` buffer (call AFTER it). */
  _export_region_len?(): number;
  /**
   * Emit node `id`'s subtree as a VECTOR PDF (Task 5.6 — `export_node_pdf` in
   * `wasm_api.rs`), stash the bytes into a static buffer, and return its pointer.
   * Vector + resolution-independent, so there is NO scale/format/quality — only
   * `id` + `contentsOnly`. Pair with `_export_node_pdf_len` (call AFTER). An empty
   * buffer signals a hard `PdfExportError` (unknown / hidden / degenerate root).
   */
  _export_node_pdf(id: number, contentsOnly: number): number;
  /** Byte length of the last `_export_node_pdf` buffer (call AFTER it). */
  _export_node_pdf_len(): number;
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
  /**
   * The native VECTOR-PDF counterpart of {@link RenderCoreExportExports._export_node_pdf}
   * — the `export_node_pdf` IPC round-trip (no shared heap → a `Promise`). Vector,
   * so only `id` + `contentsOnly`. `null` = a hard `PdfExportError` on the Rust side.
   */
  exportNodePdf(id: number, contentsOnly: boolean): Promise<Uint8Array | null>;
  /**
   * The native counterpart of {@link RenderCoreExportExports._export_region} —
   * one offscreen bake of the ordered scene roots through an explicit
   * world-to-screen camera. `null` = the host produced no bytes.
   */
  exportRegion(
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    background: number,
  ): Promise<Uint8Array | null>;
}

/**
 * The report every raster export carries. Raster bakes the whole subtree to
 * pixels, so nothing degrades PER-ELEMENT (the fidelity vocabulary is for the
 * vector/SVG path) — the honest report is empty. Frozen + shared: an
 * {@link ExportReport} is immutable, so one instance is safe to hand to every
 * result. A whole-export failure is carried by the {@link ExportError}, not by a
 * per-element outcome.
 */
const EMPTY_REPORT: ExportReport = createExportReportBuilder().build();

/**
 * Build the plan the pure budget predicates read. Only `scale` + `limits` are
 * consumed by `withinPixelBudget` / `withinByteBudget`; the remaining fields are
 * present solely to satisfy the {@link ExportPlan} shape (the raster FFI has no
 * background parameter, so `transparentBackground` is a benign default).
 */
function planFrom(opts: ExportNodeOptions): ExportPlan {
  return {
    format: opts.format,
    scale: opts.scale,
    contentsOnly: opts.contentsOnly ?? true,
    transparentBackground: true,
    limits: opts.limits,
    signal: opts.signal,
  };
}

/** Shared precondition gate for both hosts: cancellation, id/scale validity, and
 *  the pre-allocation pixel budget. Returns a failing {@link ExportResult} to
 *  short-circuit, or the resolved interned `id` to proceed. */
function precheck(
  nodeId: string,
  opts: ExportNodeOptions,
  idResolver: ExportNodeIdResolver,
): { block: ExportResult } | { id: number } {
  // Already-aborted → cancelled BEFORE any work (both hosts).
  if (opts.signal?.aborted) {
    return { block: exportError({ kind: 'cancelled' }, EMPTY_REPORT) };
  }
  const id = idResolver(nodeId);
  if (id === undefined) {
    return { block: exportError({ kind: 'failed', detail: 'node id not interned (unknown or retired)' }, EMPTY_REPORT) };
  }
  if (!(opts.scale > 0)) {
    return { block: exportError({ kind: 'failed', detail: `non-positive scale (${opts.scale})` }, EMPTY_REPORT) };
  }
  // Pixel ceiling BEFORE allocation — never hand an over-budget size to the
  // renderer (the 4096² render-core cap is only a backstop).
  if (opts.bounds && !withinPixelBudget(planFrom(opts), opts.bounds.width, opts.bounds.height)) {
    const devicePixels = opts.bounds.width * opts.scale * (opts.bounds.height * opts.scale);
    return {
      block: exportError(
        { kind: 'resource-limit', limit: 'pixels', detail: `${devicePixels} device px exceeds maxPixels ${opts.limits?.maxPixels}` },
        EMPTY_REPORT,
      ),
    };
  }
  return { id };
}

/** Post-bake byte-ceiling gate — a pre-alloc byte estimate is unreliable, so the
 *  ENCODED output is what's measured. Returns a failing result or `null` (within
 *  budget). Documented acceptable per Task 5.2. */
function byteBudgetBlock(opts: ExportNodeOptions, byteLength: number): ExportResult | null {
  if (!withinByteBudget(planFrom(opts), byteLength)) {
    return exportError(
      { kind: 'resource-limit', limit: 'bytes', detail: `${byteLength} bytes exceeds maxBytes ${opts.limits?.maxBytes}` },
      EMPTY_REPORT,
    );
  }
  return null;
}

function regionPlan(opts: ExportRegionOptions): ExportPlan {
  return { format: 'jpg', scale: opts.dpr, contentsOnly: true, transparentBackground: false, limits: opts.limits, signal: opts.signal };
}

function regionPrecheck(opts: ExportRegionOptions): ExportResult | null {
  if (opts.signal?.aborted) return exportError({ kind: 'cancelled' }, EMPTY_REPORT);
  const { viewport } = opts;
  if (![viewport.x, viewport.y, viewport.scale, opts.width, opts.height, opts.dpr, opts.background].every(Number.isFinite)
    || viewport.scale <= 0 || opts.width <= 0 || opts.height <= 0 || opts.dpr <= 0 || opts.background < 0 || opts.background > 0xffffff) {
    return exportError({ kind: 'failed', detail: 'invalid export region' }, EMPTY_REPORT);
  }
  if (!withinPixelBudget(regionPlan(opts), opts.width, opts.height)) {
    return exportError({ kind: 'resource-limit', limit: 'pixels', detail: 'region exceeds maxPixels' }, EMPTY_REPORT);
  }
  return null;
}

/** Copy a serialized export only after proving its pointer/length stays inside
 * the current WASM heap. FFI numbers are untrusted: `slice` otherwise silently
 * truncates an out-of-range read and can publish a corrupt partial image. */
function copyWasmExportBuffer(mod: Pick<RenderCoreExportExports, 'HEAPU8'>, ptr: number, len: number): Uint8Array | null {
  if (!Number.isSafeInteger(ptr) || !Number.isSafeInteger(len) || ptr <= 0 || len <= 0) return null;
  const end = ptr + len;
  if (!Number.isSafeInteger(end) || end > mod.HEAPU8.byteLength) return null;
  return mod.HEAPU8.slice(ptr, end);
}

/**
 * The real {@link ExportChannel} over a render-core wasm module. `idResolver`
 * maps string node ids to the interned numeric ids the wasm exports take.
 */
export function createRenderCoreExportChannel(
  mod: RenderCoreExportExports,
  idResolver: ExportNodeIdResolver,
): SyncExportChannel {
  return {
    exportNode(nodeId: string, opts: ExportNodeOptions): ExportResult {
      const pre = precheck(nodeId, opts, idResolver);
      if ('block' in pre) return pre.block;

      // The wasm bake is a SINGLE synchronous, non-preemptible blocking call. The
      // signal was checked in `precheck` (JS is single-threaded — it cannot fire
      // between there and here). Interrupting the bake mid-flight needs a
      // render-core-side cooperative-cancellation ABI.
      // TODO(export-cancel): deeper cancellation of an in-flight wasm bake (a
      //   render-core `export_cancel` / budget-cursor hook) — the sync path can
      //   only honor a signal at the boundary, never during the blocking call.
      try {
        // ORDER CONTRACT (render-core `wasm_api.rs`): the serialize FFI stashes the
        // encoded bytes into a static buffer and returns its pointer; the `_len`
        // companion reports the length of THAT serialize — it MUST be read AFTER.
        // Reading it first returns the PREVIOUS export's length (mirrors the
        // text-snapshot / sample-pixels order bug). PDF is a vector, resolution-
        // independent SECOND FFI (no scale/format/quality); raster keeps the format
        // code + quality.
        let ptr: number;
        let len: number;
        if (opts.format === 'pdf') {
          ptr = mod._export_node_pdf(pre.id, (opts.contentsOnly ?? true) ? 1 : 0);
          len = mod._export_node_pdf_len();
        } else {
          const code = EXPORT_FORMAT_CODE[opts.format];
          const quality = Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY);
          ptr = mod._export_node(pre.id, opts.scale, code, quality, (opts.contentsOnly ?? true) ? 1 : 0);
          len = mod._export_node_len();
        }
        const bytes = copyWasmExportBuffer(mod, ptr, len);
        if (!bytes) {
          return exportError({ kind: 'failed', detail: 'render-core produced an empty buffer' }, EMPTY_REPORT);
        }

        const overByte = byteBudgetBlock(opts, bytes.length);
        if (overByte) return overByte;

        return exportOk(bytes, EMPTY_REPORT);
      } catch {
        // A wasm trap in `_export_node` (OOM / abort) is a typed `failed`, never a
        // throw that escapes as an unhandled rejection (the export op is called as
        // `void runExport(...)`). Symmetric with the async channel.
        return exportError({ kind: 'failed', detail: 'wasm export trapped' }, EMPTY_REPORT);
      }
    },
    exportRegion(opts: ExportRegionOptions): ExportResult {
      const blocked = regionPrecheck(opts);
      if (blocked) return blocked;
      try {
        if (!mod._export_region || !mod._export_region_len) {
          return exportError({ kind: 'failed', detail: 'render-core region export is unavailable' }, EMPTY_REPORT);
        }
        const ptr = mod._export_region(opts.viewport.x, opts.viewport.y, opts.viewport.scale, opts.width, opts.height, opts.dpr, opts.background);
        // ORDER CONTRACT: the length companion reports the length of THAT
        // serialize, so it MUST be read after it.
        const len = mod._export_region_len();
        const bytes = copyWasmExportBuffer(mod, ptr, len);
        if (!bytes) return exportError({ kind: 'failed', detail: 'render-core produced an invalid region buffer' }, EMPTY_REPORT);
        if (!withinByteBudget(regionPlan(opts), bytes.length)) {
          return exportError({ kind: 'resource-limit', limit: 'bytes', detail: 'region exceeds maxBytes' }, EMPTY_REPORT);
        }
        return exportOk(bytes, EMPTY_REPORT);
      } catch {
        return exportError({ kind: 'failed', detail: 'wasm region export trapped' }, EMPTY_REPORT);
      }
    },
  };
}

/**
 * The async {@link ExportChannel} over a NATIVE (Tauri/Metal) host. Same
 * intern-table `idResolver` and never-silent contract as the sync channel, but the
 * encoded bytes come back over the `export_node` IPC round-trip as a `Promise`.
 * NEVER rejects — a dead host / IPC failure resolves to `failed`; an aborted
 * signal / elapsed `maxMs` races the in-flight reply to `cancelled` /
 * `resource-limit(time)`.
 */
export function createAsyncRenderCoreExportChannel(
  host: RenderCoreAsyncExport,
  idResolver: ExportNodeIdResolver,
): ExportChannel {
  return {
    async exportNode(nodeId: string, opts: ExportNodeOptions): Promise<ExportResult> {
      const pre = precheck(nodeId, opts, idResolver);
      if ('block' in pre) return pre.block;
      const { id } = pre;

      // The host reply (an IPC round-trip that CAN be interrupted by a slow bake)
      // races the cancellation guards: a signal abort → `cancelled`, an elapsed
      // `maxMs` → `resource-limit(time)`. Whichever settles first wins; the losers
      // are torn down in `finally`.
      const { signal } = opts;
      const maxMs = opts.limits?.maxMs;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      const guard = new Promise<ExportResult>((resolve) => {
        if (signal) {
          onAbort = () => resolve(exportError({ kind: 'cancelled' }, EMPTY_REPORT));
          signal.addEventListener('abort', onAbort, { once: true });
        }
        if (maxMs !== undefined) {
          timer = setTimeout(
            () => resolve(exportError({ kind: 'resource-limit', limit: 'time', detail: `exceeded maxMs ${maxMs}` }, EMPTY_REPORT)),
            maxMs,
          );
        }
      });

      const work = (async (): Promise<ExportResult> => {
        try {
          // PDF is a vector, resolution-independent SECOND IPC (no scale/format/
          // quality); raster passes the format code + quality.
          const bytes =
            opts.format === 'pdf'
              ? await host.exportNodePdf(id, opts.contentsOnly ?? true)
              : await host.exportNode(
                  id,
                  opts.scale,
                  EXPORT_FORMAT_CODE[opts.format],
                  Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY),
                  opts.contentsOnly ?? true,
                );
          // Page-switch race guard: if the node's interned id changed during the
          // IPC round-trip (a page switch re-seeded the id space via a fresh
          // serializer + BULK), the returned bytes may belong to a DIFFERENT node
          // in the new mirror — fail rather than save the wrong node. The wasm
          // path is synchronous, so it can't hit this window.
          if (idResolver(nodeId) !== id) {
            return exportError({ kind: 'failed', detail: 'interned id changed mid-export (page-switch race)' }, EMPTY_REPORT);
          }
          if (!bytes || bytes.length === 0) {
            return exportError({ kind: 'failed', detail: 'native host produced an empty buffer' }, EMPTY_REPORT);
          }
          const overByte = byteBudgetBlock(opts, bytes.length);
          if (overByte) return overByte;
          return exportOk(bytes, EMPTY_REPORT);
        } catch {
          // Dead host / IPC failure → typed `failed`, never a thrown export.
          return exportError({ kind: 'failed', detail: 'native host rejected (dead host / IPC failure)' }, EMPTY_REPORT);
        }
      })();

      try {
        return await Promise.race([work, guard]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (onAbort && signal) signal.removeEventListener('abort', onAbort);
      }
    },

    async exportRegion(opts: ExportRegionOptions): Promise<ExportResult> {
      const blocked = regionPrecheck(opts);
      if (blocked) return blocked;
      try {
        const bytes = await host.exportRegion(
          opts.viewport.x,
          opts.viewport.y,
          opts.viewport.scale,
          opts.width,
          opts.height,
          opts.dpr,
          opts.background,
        );
        if (!bytes || bytes.length === 0) {
          return exportError({ kind: 'failed', detail: 'native host produced an empty region buffer' }, EMPTY_REPORT);
        }
        if (!withinByteBudget(regionPlan(opts), bytes.length)) {
          return exportError({ kind: 'resource-limit', limit: 'bytes', detail: 'region exceeds maxBytes' }, EMPTY_REPORT);
        }
        return exportOk(bytes, EMPTY_REPORT);
      } catch {
        // Dead host / IPC failure → typed `failed`, never a thrown export.
        return exportError({ kind: 'failed', detail: 'native host rejected (dead host / IPC failure)' }, EMPTY_REPORT);
      }
    },
  };
}

/**
 * Stub {@link ExportChannel} for callers that don't have a render-core module yet
 * (for example before the engine is attached). Every export
 * fails with a typed `failed` error so a consumer degrades to "export
 * unavailable" (never-silent) rather than silently downloading nothing.
 */
export function createStubExportChannel(): SyncExportChannel {
  return {
    exportNode(): ExportResult {
      return exportError({ kind: 'failed', detail: 'no render-core export channel registered' }, EMPTY_REPORT);
    },
    exportRegion(): ExportResult {
      return exportError({ kind: 'failed', detail: 'no render-core export channel registered' }, EMPTY_REPORT);
    },
  };
}
