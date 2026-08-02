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
 *   - `_export_node(...)` / `_export_region(...)` ENQUEUE the request. Neither
 *     produces bytes, and render-core runs one job at a time — but a second
 *     request WAITS for the first rather than displacing it, and that queue lives
 *     in render-core, so both hosts get it from the same code (there is no
 *     concurrency policy on this side to pick);
 *   - `_export_step(budgetMs)` advances it: `0` = Full (bytes ready), `1` =
 *     Partial (call again), a NEGATIVE code = the core has no state;
 *   - `_export_take()` stashes the finished bytes into a static buffer and
 *     returns its pointer, then `_export_take_len()` reports that buffer's byte
 *     length — read AFTER the take (order contract, mirroring `_sample_pixels`).
 *     The bytes are copied off `HEAPU8` before returning (the heap can be
 *     detached/grown, and the static buffer is overwritten by the next call).
 *     ONE TAKE ANSWERS ONE REQUEST — it also retires that request in the core and
 *     starts the next — so all this channel owes a queue of exports is to hand
 *     each take's bytes to the request that asked for them, in order.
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
   * The driver can no longer schedule steps — its frame loop is going away. Every
   * export still waiting on this channel is DROPPED (through `_export_take`, the
   * only cancel render-core has) and settles `cancelled`. One take per
   * outstanding request, never the remainder of a bake the user is walking away
   * from.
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

/** Everything the wasm channel needs beyond the module + id resolver. */
export interface RenderCoreExportChannelOptions {
  scheduleStep: ExportStepScheduler;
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
   * ENQUEUE an export of node `id`'s subtree at `scale`× its world visual bounds,
   * encoded as `format` (0 = PNG, 1 = JPEG @ `quality`). Produces NO bytes —
   * drive the job with `_export_step`, then collect it with `_export_take`. A
   * request made while another export is unanswered waits its turn behind it.
   */
  _export_node(id: number, scale: number, format: number, quality: number, contentsOnly: number): void;
  /**
   * ENQUEUE an export of the ordered scene roots through an explicit
   * world-to-screen camera (the region bake is opaque by contract and
   * preview-sized, so render-core fixes its format). Produces NO bytes — same
   * step/take drive as `_export_node`, and the same one job queue. Optional:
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
   * ONE TAKE ANSWERS ONE REQUEST: it also retires that request inside render-core
   * and starts the next queued one, so a second take reads the NEXT request's
   * bytes rather than this one's again.
   *
   * ALSO THE CANCEL: the Rust side takes the job unconditionally, so calling
   * this on an UNFINISHED job abandons it (releasing its offscreen surface) and
   * returns an empty buffer. The abort path uses exactly that — which is why it
   * is available to the request being SERVED and to nobody else: a take made on
   * behalf of a request still waiting would drop somebody else's job.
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

/** One request waiting on render-core's export queue for the bytes it asked for. */
interface ExportWaiter {
  /** Idempotent: the first outcome wins, so a cancelled request stays cancelled
   *  even though its turn is still collected (and discarded) later. */
  settle(outcome: ExportJobOutcome): void;
}

/**
 * Enqueues export requests on one wasm module and drives render-core's queue to
 * completion through the host's {@link ExportStepScheduler}.
 *
 * IT OWNS THE TRANSPORT, NOT THE POLICY. Whether a second request waits or
 * displaces the first is render-core's answer now — it queues them, so both hosts
 * behave the same without either one arranging it. What is left here is the half
 * that cannot be shared, because only this side knows which promise a set of
 * bytes belongs to: render-core runs its queue oldest-first and each
 * `_export_take` answers exactly one request, so keeping the waiters in that same
 * order is the whole hand-off.
 *
 * ONE STEP LOOP, not one per request: the core has a single job, so a second
 * concurrent step would spend a slice re-entering the same one — and, worse, two
 * steps racing to observe `Full` would let the later request's step take the
 * earlier request's bytes.
 */
function createWasmExportDriver(
  mod: RenderCoreExportExports,
  scheduleStep: ExportStepScheduler,
): (start: () => void, signal: AbortSignal | undefined) => Promise<ExportJobOutcome> {
  /** The requests render-core owes an answer, OLDEST FIRST — its own order. */
  const waiting: ExportWaiter[] = [];
  /** Whether a step is already with the host, so the loop is armed exactly once. */
  let stepScheduled = false;

  const pump = (): void => {
    if (stepScheduled || waiting.length === 0) return;
    stepScheduled = true;
    scheduleStep(step);
  };

  /**
   * Collect the finished job and hand it to the request whose turn it was.
   *
   * ORDER CONTRACT (render-core `wasm_api.rs`): the take stashes the encoded
   * bytes into a static buffer and returns its pointer; the `_len` companion
   * reports the length of THAT take — it MUST be read AFTER. Reading it first
   * returns the PREVIOUS export's length (mirrors the text-snapshot /
   * sample-pixels order bug).
   */
  const collect = (): void => {
    const ptr = mod._export_take();
    const len = mod._export_take_len();
    const bytes = copyWasmExportBuffer(mod, ptr, len);
    waiting.shift()?.settle(
      bytes
        ? { kind: 'bytes', bytes }
        // An empty take means "no export": a rejected request, an encoder
        // failure, or a job an incoming delta / font / asset registration
        // cancelled.
        : { kind: 'failed', detail: 'render-core produced an empty buffer' },
    );
  };

  /**
   * Give up every request still waiting — AND their turns with them. One
   * `_export_take` per outstanding request retires it inside render-core (and
   * drops whichever job is being served), which is what keeps the two queues from
   * being left out of step: a turn this driver had forgotten would be collected
   * later by whichever request came next, and answered with somebody else's
   * bytes. It costs one take per request, never the time the bakes would have
   * taken.
   *
   * WHICH IS ALSO THE STANDING RISK OF THIS DESIGN, stated once here because this
   * is where takes are made without bytes being wanted: `_export_take` retires a
   * queue slot as well as dropping a job, so the pairing everything here rests on
   * — waiter `i` answers request `i` — holds only while every take is matched by
   * a shift. A STRAY OR DUPLICATED take pops a slot with no shift behind it, and
   * from then on each caller collects the bytes of the request BEHIND it — and
   * reports SUCCESS, because `collect` settles `bytes` and `finishNodeExport`'s
   * only guard catches a changed interned id, not a swapped image. The offset
   * lasts as long as requests keep overlapping: once the queue drains, the last
   * caller takes an empty buffer, fails cleanly, and the two lists re-align. A
   * MISSED take is the mirror image, and is the fault described just above. With
   * a single outstanding request either one merely fails that export.
   *
   * Two things keep it from happening and neither is checked at runtime:
   * `getExportChannel` memoizes one channel per engine, and the preview baker gets
   * its own render-core module (`loadRenderCore` builds a fresh instance per
   * call), so no two drivers ever take from one queue. A third driver over an
   * existing module would break both.
   */
  const giveUpAll = (outcome: ExportJobOutcome): void => {
    for (const waiter of waiting.splice(0)) {
      try {
        mod._export_take();
      } catch {
        // Best-effort release; the outcome is decided either way.
      }
      waiter.settle(outcome);
    }
  };

  const step: ExportStep = {
    run: () => {
      stepScheduled = false;
      if (waiting.length === 0) return;
      try {
        const code = mod._export_step(EXPORT_STEP_BUDGET_MS);
        if (isPartial(code)) {
          pump();
          return;
        }
        if (code < 0) {
          // No export state at all — so nothing this driver is owed can still be
          // answered, and nothing is left holding a turn (an uninitialized core
          // has no queue for the takes below to retire).
          giveUpAll({ kind: 'failed', detail: 'render-core has no export state (uninitialized core)' });
          return;
        }
        collect();
        pump();
      } catch (error) {
        giveUpAll({ kind: 'failed', detail: threwDetail(error) });
      }
    },
    // No frames left to spend, so every turn render-core still owes is
    // uncollectable — give them all up rather than leaving their callers awaiting
    // a bake nobody is waiting for.
    abandon: () => {
      stepScheduled = false;
      giveUpAll({ kind: 'cancelled' });
    },
  };

  /**
   * Cancel one request. `_export_take` IS render-core's cancel (see its doc), and
   * it answers the request being SERVED — so it is the front waiter's to use and
   * nobody else's: taking on behalf of a request still waiting would drop
   * somebody else's job. A waiting request therefore settles here and leaves a
   * tombstone, whose turn is collected and discarded when it comes.
   *
   * CANCELLING A WAITING REQUEST DOES NOT SAVE ITS WORK, and that is a real cost
   * to state rather than discover. The request is already in render-core's queue
   * when the abort lands, and there is no way to withdraw it — so on its turn the
   * core still builds the job, paints it and encodes it in full, with this driver
   * pumping steps and the host's loop kept awake for all of it, before
   * {@link collect} throws the bytes away. The caller's promise settles
   * immediately; the machine does not. (The chain this replaced short-circuited
   * an abort that arrived before `start()`, because it had not enqueued yet.)
   *
   * Nothing reaches this today — no production caller passes `signal` on the
   * raster path — but {@link ExportNodeOptions.signal} is public surface, so the
   * first `AbortController` consumer pays a whole bake per cancelled request. The
   * fix, if that day comes, is a withdraw on the render-core queue rather than
   * anything on this side.
   */
  const cancel = (waiter: ExportWaiter): void => {
    if (waiting[0] === waiter) {
      try {
        mod._export_take();
      } catch {
        // Best-effort release; the outcome is `cancelled` either way.
      }
      waiting.shift();
    }
    waiter.settle({ kind: 'cancelled' });
    // Only the front branch took, and that take started whatever was behind it,
    // so that job needs a step. A tombstone cancel took nothing and finds a step
    // already armed, which `pump` treats as a no-op — correct either way.
    pump();
  };

  return (start, signal) =>
    new Promise<ExportJobOutcome>((resolve) => {
      let settled = false;
      const waiter: ExportWaiter = {
        settle: (outcome) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          resolve(outcome);
        },
      };
      const onAbort = (): void => cancel(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        // ENQUEUED IN THIS TURN, always: render-core decides when the request
        // runs, so there is nothing for this side to defer — and a request that
        // reached the core is a turn that will be answered.
        start();
      } catch (error) {
        // It never reached the core, so no turn is owed for it and this waiter
        // must not join the queue — it would collect somebody else's bytes.
        waiter.settle({ kind: 'failed', detail: threwDetail(error) });
        return;
      }
      waiting.push(waiter);
      pump();
    });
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
  { scheduleStep }: RenderCoreExportChannelOptions,
): ExportChannel {
  const driveJob = createWasmExportDriver(mod, scheduleStep);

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
 * CONCURRENCY NEEDS NOTHING HERE, and that is not this channel being simpler than
 * the wasm one — it is that nothing on this path can interleave two exports. The
 * transport serializes first: the Tauri host runs every RenderHost-bound invoke
 * through one FIFO with a single request in flight, and an export is a barrier
 * there, so a second request is not even sent until the first answers. Behind it
 * render-core's export queue would hold the same order anyway, and the render
 * thread holds the replies to match. Two exports fired in one turn — the Export
 * row button, a plugin's `Promise.all` — produce two files on this host exactly
 * as they do in the browser.
 *
 * The cost of that same serialization is the one thing worth knowing about a long
 * native bake: it holds the FIFO, so the frames the engine keeps producing queue
 * behind it. The render thread keeps painting throughout (that is what its
 * deferred reply buys), but it paints the state it already had.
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
