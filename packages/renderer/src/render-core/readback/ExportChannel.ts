/**
 * The renderer → TS OFFSCREEN EXPORT channel (X2 — Phase-7 export).
 *
 * render-core's raster export renders a node's subtree (or an explicit camera
 * region) to an offscreen Skia surface and encodes it as PNG or JPEG. This
 * channel is the typed TS seam over that FFI — the thing the product's Export
 * button, the workspace-preview baker and the SDK `exportNode` façade call to get
 * the encoded bytes back.
 *
 * ## A raster export is a BUDGETED, RESUMABLE JOB
 *
 * The wasm ABI (`wasm_api.rs`) is four exports driven in this order:
 *   - `_export_node(...)` / `_export_region(...)` START the job. Neither produces
 *     bytes, and render-core holds only ONE job at a time — so this channel
 *     serializes requests rather than letting a second one displace the first
 *     (see {@link ExportConcurrency});
 *   - `_export_step(budgetMs)` advances it: `0` = Full (bytes ready), `1` =
 *     Partial (call again), a NEGATIVE code = the core has no state;
 *   - `_export_take()` stashes the finished bytes into a static buffer and
 *     returns its pointer, then `_export_take_len()` reports that buffer's byte
 *     length — read AFTER the take (order contract, mirroring `_sample_pixels`).
 *     The bytes are copied off `HEAPU8` before returning (the heap can be
 *     detached/grown, and the static buffer is overwritten by the next call).
 *
 * The channel never spins the step loop itself: a `while (step(4) === 1)` here
 * would block the canvas for the whole export, which is precisely what the job
 * exists to stop. The HOST owns the frame, so the host owns the cadence — it
 * injects {@link ExportStepScheduler} and the channel hands it one step callback
 * at a time (`RenderCoreCanvasEngine` runs it after each rendered frame).
 *
 * `_export_take` is ALSO the cancel: `RenderState::take_export_bytes`
 * unconditionally takes the job, so taking an UNFINISHED job drops it (and
 * returns an empty buffer). That is the whole abort ABI — there is no
 * `_export_cancel` — and it is what makes an in-flight wasm bake preemptible.
 *
 * SVG export is a SEPARATE pure-engine serialization path (X1 —
 * `@repo/engine/svg-export`), not a raster. PDF (Task 5.6) is a THIRD target with
 * its OWN FFI (`export_node_pdf` — vector, resolution-independent, so no
 * scale/format/quality). Emitting a vector page draws no pixels, so there is
 * nothing divisible to budget: PDF stays ONE synchronous call routed through the
 * same `exportNode` seam.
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
 *   - **cancellation** — an already-aborted signal returns `cancelled` before any
 *     work; a signal that fires MID-JOB takes (drops) the job and returns
 *     `cancelled` on both hosts.
 *   - **time** — `maxMs` races the in-flight reply on the ASYNC (native IPC)
 *     path. The wasm path does not enforce it: a stepped job only advances on
 *     the host's frames, so a wall-clock ceiling there needs a timer of its own
 *     rather than the step loop.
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
   * bounds and resolve a typed {@link ExportResult}. Always a `Promise`: the wasm
   * bake is a budgeted job stepped across the host's frames, and the native
   * (Tauri Metal) bake crosses an async IPC boundary. NEVER a silent `null`: an
   * unknown / retired id, a non-positive scale, an empty render-core buffer, or a
   * trap all surface as `{ ok: false, error: { kind: 'failed' } }`; an over-budget
   * size as `resource-limit`; an aborted signal as `cancelled`.
   */
  exportNode(nodeId: string, opts: ExportNodeOptions): Promise<ExportResult>;
  /** Bake the ordered scene roots through an explicit world-to-screen camera. */
  exportRegion(opts: ExportRegionOptions): Promise<ExportResult>;
}

/**
 * One pending advance of a budgeted export job, handed to the host's
 * {@link ExportStepScheduler}. The host decides which of the two it does — but
 * it must do exactly one, or the export never settles.
 */
export interface ExportStep {
  /**
   * Advance the job by one {@link EXPORT_STEP_BUDGET_MS} slice. Running it
   * synchronously the moment it arrives is legal but collapses the export back
   * into a blocking loop, so only a driver that owns no visible frame should.
   */
  run(): void;
  /**
   * The driver can no longer schedule steps — its frame loop is going away. The
   * job is DROPPED (through `_export_take`, the only cancel render-core has) and
   * the export settles `cancelled`. O(1): a teardown must not pay for the
   * remainder of a bake the user is walking away from.
   */
  abandon(): void;
}

/**
 * How the host schedules ONE budgeted `_export_step`. The channel hands over a
 * step whenever the job needs advancing; the driver decides WHEN it runs
 * (`RenderCoreCanvasEngine` queues it onto its rAF loop and runs it after the
 * rendered frame; a headless baker can use a timer).
 */
export type ExportStepScheduler = (step: ExportStep) => void;

/**
 * What a SECOND export request does to one already in flight, ON THE WASM
 * CHANNEL — see {@link createAsyncRenderCoreExportChannel} for what the native
 * host does instead, which is NOT this and is not selectable.
 *
 * render-core holds exactly one job, so two requests cannot both be served at
 * once — but which of them loses is a PRODUCT decision, not a render-core one,
 * and getting it wrong turns a legitimate second click into a failed file:
 *
 * - **`'queue'`** (the default) — the newcomer waits for the running job and
 *   then starts. Two clicks on two Export rows produce two files, and a plugin
 *   doing `await Promise.all(frames.map((f) => f.exportAsync(...)))` gets N
 *   results rather than N-1 failures. Nothing in `@glaze/universal-plugin`
 *   serializes exports, so this side must.
 * - **`'supersede'`** — the running job is dropped and settles `failed`.
 *   Newest-wins is right when the output is a REGENERATED artifact of a moving
 *   document (the workspace-preview baker: a bake of a revision that has since
 *   changed is worthless the moment a newer one is asked for) and wrong for
 *   anything a user or a plugin is waiting on a file for.
 */
export type ExportConcurrency = 'queue' | 'supersede';

/** Everything the wasm channel needs beyond the module + id resolver. */
export interface RenderCoreExportChannelOptions {
  scheduleStep: ExportStepScheduler;
  /** Defaults to `'queue'` — see {@link ExportConcurrency}. */
  concurrency?: ExportConcurrency;
}

/**
 * Wall-clock slice handed to one `_export_step`. It is NOT carved out of the
 * render budget: `RENDER_BUDGET_MS = 16` is the whole frame, and a frame that
 * really spent all of it already returned Partial, so it was over budget
 * regardless. The export gets its own fixed slice on top, making a frame that
 * also advances an export cost at most `16 + 4` ms.
 */
export const EXPORT_STEP_BUDGET_MS = 4;

/**
 * render-core's Partial code — "budget spent, work left, call me again".
 *
 * `_export_step` and `render` share one status vocabulary: `0` = Full, `1` =
 * Partial, NEGATIVE = no state (uninitialized core / nothing to do). A driver
 * that treats "not Full" as Partial therefore spins forever on an uninitialized
 * core, so the re-arm test is for the ONE code that means "again", never for the
 * absence of `0`.
 */
const EXPORT_STEP_PARTIAL = 1;

/** True only for {@link EXPORT_STEP_PARTIAL} — see its doc for why `!== 0` is a trap. */
function isPartial(code: number): boolean {
  return code === EXPORT_STEP_PARTIAL;
}

/** Wasm exports the export channel reaches (leading-underscore C ABI fns). */
export interface RenderCoreExportExports {
  /**
   * START an export of node `id`'s subtree at `scale`× its world visual bounds,
   * encoded as `format` (0 = PNG, 1 = JPEG @ `quality`). Produces NO bytes —
   * drive the job with `_export_step`, then collect it with `_export_take`.
   */
  _export_node(id: number, scale: number, format: number, quality: number, contentsOnly: number): void;
  /**
   * START an export of the ordered scene roots through an explicit
   * world-to-screen camera (the region bake is opaque by contract and
   * preview-sized, so render-core fixes its format). Produces NO bytes — same
   * step/take drive as `_export_node`, and the same single job slot. Optional:
   * a host whose build predates the region export omits it and the channel
   * reports "unavailable" rather than baking the wrong thing.
   */
  _export_region?(viewportX: number, viewportY: number, scale: number, width: number, height: number, dpr: number, background: number): void;
  /**
   * Advance the in-flight export within `budgetMs`. `0` = Full (finished, or
   * there was no job at all), `1` = Partial (call again), negative = the core is
   * uninitialized. See {@link EXPORT_STEP_PARTIAL}.
   */
  _export_step(budgetMs: number): number;
  /**
   * Stash the finished export's bytes into a static buffer and return its
   * pointer. Pair with `_export_take_len` (call AFTER).
   *
   * ALSO THE CANCEL: the Rust side takes the job unconditionally, so calling
   * this on an UNFINISHED job abandons it (releasing its offscreen surface) and
   * returns an empty buffer. The abort path uses exactly that.
   */
  _export_take(): number;
  /** Byte length of the last `_export_take` buffer (call AFTER it). */
  _export_take_len(): number;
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
 * A thrown FFI call is a typed `failed`, never an escaping rejection (the export
 * op is called as `void runExport(...)`). The MESSAGE is carried through: an
 * absent export (`mod._export_step is not a function` — the wasm binary and the
 * bundle disagree on the ABI) and a genuine wasm trap both land here, and the
 * two need very different fixes.
 */
function threwDetail(error: unknown): string {
  return `render-core export call threw: ${error instanceof Error ? error.message : String(error)}`;
}

/** What one driven wasm export job produced. */
type ExportJobOutcome =
  | { kind: 'bytes'; bytes: Uint8Array }
  | { kind: 'cancelled' }
  | { kind: 'failed'; detail: string };

/** Lower a non-`bytes` job outcome to its typed {@link ExportResult}. */
function jobFailure(outcome: Exclude<ExportJobOutcome, { kind: 'bytes' }>): ExportResult {
  return outcome.kind === 'cancelled'
    ? exportError({ kind: 'cancelled' }, EMPTY_REPORT)
    : exportError({ kind: 'failed', detail: outcome.detail }, EMPTY_REPORT);
}

/**
 * Starts export jobs on one wasm module and drives each to completion through
 * the host's {@link ExportStepScheduler}.
 *
 * It owns the ONE-JOB invariant on the TS side. render-core holds a single
 * `pending_export`, so a second `_export_node` displaces the first; without a
 * hand-off here the displaced job's queued step would keep running and could
 * take the NEWER job's bytes — two exports silently swapping files.
 *
 * There are two correct hand-offs and they are NOT interchangeable, so the
 * caller picks (see {@link ExportConcurrency}): `'queue'` holds the newcomer
 * until the running job has released the slot, so N requests produce N files;
 * `'supersede'` settles the running one `failed` first, so the newest request
 * wins. `'queue'` is the default because both live product callers — the Export
 * row button and the plugin `ExportPort` — are fire-and-forget and each expects
 * its own bytes.
 */
function createWasmExportDriver(
  mod: RenderCoreExportExports,
  scheduleStep: ExportStepScheduler,
  concurrency: ExportConcurrency,
): (start: () => void, signal: AbortSignal | undefined) => Promise<ExportJobOutcome> {
  let settleActive: ((outcome: ExportJobOutcome) => void) | null = null;
  /**
   * The TAIL of the FIFO chain — the job currently holding render-core's one
   * slot, or `null` when it is free. A queued request hangs its WHOLE job,
   * `start()` included, off this, because the slot is only free once the job
   * ahead has taken (or dropped) its bytes. `runJob` resolves every outcome and
   * never rejects, so the chain cannot break on a failing export.
   */
  let pending: Promise<ExportJobOutcome> | null = null;

  const runJob = (
    start: () => void,
    signal: AbortSignal | undefined,
  ): Promise<ExportJobOutcome> =>
    new Promise<ExportJobOutcome>((resolve) => {
      // Aborted WHILE QUEUED — settle without starting. Registering the abort
      // listener below would otherwise leave a job that never touched the core
      // able to `_export_take()`, dropping whichever export currently owns the
      // slot. (`precheck` covers the already-aborted-at-call-time case; this is
      // the window the queue opened.)
      if (signal?.aborted) {
        resolve({ kind: 'cancelled' });
        return;
      }
      let settled = false;
      const settle = (outcome: ExportJobOutcome): void => {
        if (settled) return;
        settled = true;
        if (settleActive === settle) settleActive = null;
        signal?.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      // `_export_take` IS the cancel (see its doc): taking an unfinished job
      // abandons it, so a dropped export stops pinning its offscreen surface
      // immediately instead of at the next start. Shared by the abort signal and
      // by a driver that can no longer step (`ExportStep.abandon`).
      const dropJob = (): void => {
        if (settled) return;
        try {
          mod._export_take();
        } catch {
          // Best-effort release; the outcome is `cancelled` either way.
        }
        settle({ kind: 'cancelled' });
      };
      const onAbort = (): void => dropJob();
      signal?.addEventListener('abort', onAbort, { once: true });
      settleActive = settle;

      const step: ExportStep = {
        run: () => {
          // A step queued before this job was cancelled/superseded must NOT
          // touch the core — the job slot may already belong to someone else.
          if (settled) return;
          try {
            const code = mod._export_step(EXPORT_STEP_BUDGET_MS);
            if (isPartial(code)) {
              scheduleStep(step);
              return;
            }
            if (code < 0) {
              settle({ kind: 'failed', detail: 'render-core has no export state (uninitialized core)' });
              return;
            }
            // ORDER CONTRACT (render-core `wasm_api.rs`): the take stashes the
            // encoded bytes into a static buffer and returns its pointer; the
            // `_len` companion reports the length of THAT take — it MUST be read
            // AFTER. Reading it first returns the PREVIOUS export's length
            // (mirrors the text-snapshot / sample-pixels order bug).
            const ptr = mod._export_take();
            const len = mod._export_take_len();
            const bytes = copyWasmExportBuffer(mod, ptr, len);
            if (!bytes) {
              // An empty take means "no export": a rejected request, an encoder
              // failure, or a job an incoming delta / font registration cancelled.
              settle({ kind: 'failed', detail: 'render-core produced an empty buffer' });
              return;
            }
            settle({ kind: 'bytes', bytes });
          } catch (error) {
            settle({ kind: 'failed', detail: threwDetail(error) });
          }
        },
        abandon: dropJob,
      };

      try {
        start();
      } catch (error) {
        settle({ kind: 'failed', detail: threwDetail(error) });
        return;
      }
      scheduleStep(step);
    });

  return (start, signal) => {
    if (concurrency === 'supersede') {
      settleActive?.({ kind: 'failed', detail: 'superseded by a newer export' });
      return runJob(start, signal);
    }
    // AN IDLE SLOT IS TAKEN IN THIS TURN, not a microtask later: deferring the
    // first request too would make `start()` observably async for every export
    // and buy nothing — there is nobody to wait for.
    const job =
      pending === null ? runJob(start, signal) : pending.then(() => runJob(start, signal));
    pending = job;
    void job.then(() => {
      if (pending === job) pending = null;
    });
    return job;
  };
}

/**
 * Post-export gate shared by EVERY node export path (wasm raster, wasm PDF,
 * native IPC).
 *
 * The page-switch race guard lives here because no host is immune any more: if
 * the node's interned id changed while the export was in flight (a page switch
 * re-seeded the id space via a fresh serializer + BULK), the returned bytes may
 * belong to a DIFFERENT node in the new mirror — fail rather than save the wrong
 * node.
 */
function finishNodeExport(
  nodeId: string,
  id: number,
  opts: ExportNodeOptions,
  idResolver: ExportNodeIdResolver,
  bytes: Uint8Array,
): ExportResult {
  if (idResolver(nodeId) !== id) {
    return exportError({ kind: 'failed', detail: 'interned id changed mid-export (page-switch race)' }, EMPTY_REPORT);
  }
  return byteBudgetBlock(opts, bytes.length) ?? exportOk(bytes, EMPTY_REPORT);
}

/**
 * The real {@link ExportChannel} over a render-core wasm module. `idResolver`
 * maps string node ids to the interned numeric ids the wasm exports take, and
 * `scheduleStep` is how the host advances the budgeted job (see
 * {@link ExportStepScheduler}).
 */
export function createRenderCoreExportChannel(
  mod: RenderCoreExportExports,
  idResolver: ExportNodeIdResolver,
  { scheduleStep, concurrency = 'queue' }: RenderCoreExportChannelOptions,
): ExportChannel {
  const driveJob = createWasmExportDriver(mod, scheduleStep, concurrency);

  return {
    async exportNode(nodeId: string, opts: ExportNodeOptions): Promise<ExportResult> {
      const pre = precheck(nodeId, opts, idResolver);
      if ('block' in pre) return pre.block;

      // PDF is a vector, resolution-independent SECOND FFI with nothing
      // divisible to budget — one synchronous serialize + length read, the same
      // static-buffer order contract as the raster take.
      if (opts.format === 'pdf') {
        try {
          const ptr = mod._export_node_pdf(pre.id, (opts.contentsOnly ?? true) ? 1 : 0);
          const len = mod._export_node_pdf_len();
          const bytes = copyWasmExportBuffer(mod, ptr, len);
          if (!bytes) {
            return exportError({ kind: 'failed', detail: 'render-core produced an empty buffer' }, EMPTY_REPORT);
          }
          return finishNodeExport(nodeId, pre.id, opts, idResolver, bytes);
        } catch (error) {
          return exportError({ kind: 'failed', detail: threwDetail(error) }, EMPTY_REPORT);
        }
      }

      const code = EXPORT_FORMAT_CODE[opts.format];
      const quality = Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY);
      const outcome = await driveJob(
        () => mod._export_node(pre.id, opts.scale, code, quality, (opts.contentsOnly ?? true) ? 1 : 0),
        opts.signal,
      );
      if (outcome.kind !== 'bytes') return jobFailure(outcome);
      return finishNodeExport(nodeId, pre.id, opts, idResolver, outcome.bytes);
    },

    async exportRegion(opts: ExportRegionOptions): Promise<ExportResult> {
      const blocked = regionPrecheck(opts);
      if (blocked) return blocked;
      const startRegion = mod._export_region;
      if (!startRegion) {
        return exportError({ kind: 'failed', detail: 'render-core region export is unavailable' }, EMPTY_REPORT);
      }
      const outcome = await driveJob(
        () => startRegion(opts.viewport.x, opts.viewport.y, opts.viewport.scale, opts.width, opts.height, opts.dpr, opts.background),
        opts.signal,
      );
      if (outcome.kind !== 'bytes') return jobFailure(outcome);
      if (!withinByteBudget(regionPlan(opts), outcome.bytes.length)) {
        return exportError({ kind: 'resource-limit', limit: 'bytes', detail: 'region exceeds maxBytes' }, EMPTY_REPORT);
      }
      return exportOk(outcome.bytes, EMPTY_REPORT);
    },
  };
}

/**
 * The {@link ExportChannel} over a NATIVE (Tauri/Metal) host. Same intern-table
 * `idResolver` and never-silent contract as the wasm channel, but the encoded
 * bytes come back over the `export_node` IPC round-trip, so there is nothing for
 * the host to step: the native side already defers its reply until the bake is
 * done. NEVER rejects — a dead host / IPC failure resolves to `failed`; an
 * aborted signal / elapsed `maxMs` races the in-flight reply to `cancelled` /
 * `resource-limit(time)`.
 *
 * CONCURRENCY IS NOT THE WASM CHANNEL'S. There is no queue here and
 * {@link ExportConcurrency} does not reach this host: the render thread holds one
 * job and one held reply, so a second request supersedes the first and the
 * displaced caller is answered with the empty "no export" buffer, which this
 * channel reports as `failed`. Two exports fired in one turn — the Export row
 * button, a plugin's `Promise.all` — therefore still lose all but the last one on
 * Tauri. Closing that gap means queueing on the native side (the reply is held
 * there, not here), which is a separate change; until then the guarantee the wasm
 * channel gives is a WASM guarantee and this comment is the whole story on the
 * other host.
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
          if (!bytes || bytes.length === 0) {
            return exportError({ kind: 'failed', detail: 'native host produced an empty buffer' }, EMPTY_REPORT);
          }
          // The page-switch race guard + byte ceiling are the SHARED post-export
          // path (see `finishNodeExport`) — every host can now span that window.
          return finishNodeExport(nodeId, id, opts, idResolver, bytes);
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
export function createStubExportChannel(): ExportChannel {
  const unavailable = (): Promise<ExportResult> =>
    Promise.resolve(exportError({ kind: 'failed', detail: 'no render-core export channel registered' }, EMPTY_REPORT));
  return { exportNode: unavailable, exportRegion: unavailable };
}
