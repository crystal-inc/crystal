/**
 * `TauriRenderCoreHost` — the IPC transport implementation of `RenderCoreHost`
 * (`@repo/renderer`) that drives the NATIVE Metal
 * render-core across the Tauri v2 command boundary. The `RenderCoreCanvasEngine`
 * engine holds this instead of the in-process WASM handle.
 *
 * DESIGN (mirrors the Rust `RenderHost`):
 *   - PER-FRAME methods DO NOT INVOKE. `applyDeltas`, `setViewport`, `setChrome`,
 *     `setBackground` and the three `setModifier*` plus `cleanModifiers` buffer a
 *     record, and `render()` — the frame boundary — ships the accumulated frame as
 *     ONE `frame_commit`. That indivisibility is the whole point: see the
 *     FRAME-COMMIT WIRE FORMAT block below.
 *   - The REMAINING VOID methods are FIRE-AND-FORGET — `invoke` is issued
 *     synchronously and the returned promise is NOT awaited. The FIRST rejection
 *     LATCHES the host DEAD: `onHostDead(reason)` fires ONCE and every later call
 *     is a no-op. The mount (`useCanvasEngine`) uses `onHostDead` to surface a
 *     fatal renderer state.
 *   - `applyDeltas` returns a promise settled by the FRAME's reply, not by an
 *     invoke of its own: `flushFrame` resolves every delta buffered into the frame
 *     with the frame's i32 status, and maps a rejected frame to latch-dead +
 *     `-100`. CRUCIAL bounded contract: once DEAD, `applyDeltas` returns a resolved
 *     `0` (no-op success) — NOT a rejection or a negative code — so the engine's
 *     `recoverFromLateDeltaError` does NOT re-arm a BULK every frame against a
 *     permanently-failing transport; it idles while `onHostDead` surfaces the
 *     terminal renderer failure. A frame abandoned by teardown settles the same
 *     way, so a buffered delta promise never dangles.
 *   - VALUE reads (`textExtents` / `layoutSnapshot` / `readFrameMetrics`) are
 *     SYNC-OR-CACHED: a miss returns null (or a zero snapshot for metrics) AND
 *     fires ONE background `invoke` (in-flight-deduped per key) that warms the
 *     cache for the NEXT frame. The TEXT caches are invalidated on every
 *     `applyDeltas` (coarse invalidation; consumers
 *     tolerate a null via their cached readback + per-frame re-poll). An epoch
 *     guard drops a text refresh that resolves after an intervening invalidation.
 *     `readFrameMetrics` is the EXCEPTION: metrics change per RENDER not per
 *     delta, so its last completed cache value SURVIVES invalidation and it
 *     self-refreshes on every call at the HUD's poll cadence. A refresh that
 *     straddles invalidation or teardown is discarded.
 *   - `samplePixel` returns the invoke promise directly (async eyedropper read).
 *   - `setCanvasActive` is EXEMPT from the dead-latch no-op: it touches only the
 *     injected `CAMetalLayer` on the main thread (never the RenderHost), so it
 *     stays valid after render-thread death — the dispose `false` must still
 *     reach native or a stale Metal frame remains visible after renderer death.
 *   - `render` does not RENDER — the native side schedules its own frames. It is
 *     the frame boundary, and the one place a `frame_commit` is issued. It always
 *     reports Full (`0`): the render thread owns its own timeslicing, so there is
 *     no Partial for it to hand back.
 *   - `isContextLost` is always false (no GL context to lose on the TS side).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * COMMAND PROTOCOL (the Rust side implements the same names and layouts)
 * ═══════════════════════════════════════════════════════════════════════════
 * Command names are the wasm export names WITHOUT the leading underscore
 * (snake_case). `frame_commit` is the one exception — it has no wasm twin,
 * because batching is a native TRANSPORT concern the browser host does not have.
 * Binary payloads travel as the raw invoke BODY (a `Uint8Array` —
 * Tauri v2 carries an `ArrayBuffer`/`Uint8Array` argument as a raw request body).
 * Scalar companions that must ride WITH a binary body are packed as a fixed
 * little-endian `u32` HEADER PREFIXED to the bytes — chosen over "JSON args + raw
 * body" because a header works regardless of whether the installed Tauri invoke
 * can carry BOTH a body and structured args (verified unavailable to us here — no
 * Tauri runtime — so the header is THE protocol). Non-binary calls pass a plain
 * JSON args object.
 *
 * UNITS below are exactly what the WASM path sends at each call site — the Rust
 * side must interpret them identically. Citations point at the wasm caller.
 *
 * ── PER-FRAME STATE: no command of its own ─────────────────────────────────
 * These do NOT invoke. Each buffers one little-endian RECORD into the frame
 * (see FRAME-COMMIT WIRE FORMAT below), and `render()` ships the whole frame as
 * ONE `frame_commit` — a raw body, replying with the frame's delta status. The
 * units are unchanged from the per-command era; only the carrier moved.
 *
 *   method              | frame record        | record body
 *   --------------------|---------------------|----------------------------------
 *   applyDeltas         | APPLY_DELTAS        | delta bytes (variable)
 *   setChrome           | SET_CHROME          | chrome bytes (variable)
 *   setViewport         | SET_VIEWPORT        | f32 × 6: x, y, scale, w, h, dpr
 *                       |                     |   x,y = WORLD-units pan (screen px ÷ scale);
 *                       |                     |   scale = unitless zoom; w,h = DEVICE px
 *                       |                     |   (canvas.width/height); dpr = devicePixelRatio.
 *                       |                     |   (RenderCoreCanvasEngine.pushCamera)
 *   setBackground       | SET_BACKGROUND      | u32 × 3: bgColor, dotColor, pattern
 *                       |                     |   bgColor,dotColor = 0xRRGGBB u32; pattern u32
 *                       |                     |   = 1 plain / 0 dots (RenderCoreCanvasEngine)
 *   setModifier         | SET_MODIFIER        | u32 id ++ f32 × 2: tx, ty
 *                       |                     |   tx,ty = WORLD-units LOCAL delta
 *                       |                     |   (PresenceModifierBridge)
 *   setModifierBox      | SET_MODIFIER_BOX    | u32 id ++ f32 × 5: x, y, w, h, rotation
 *                       |                     |   x,y,w,h = LOCAL world-units box; rotation = DEGREES
 *                       |                     |   (engine passthrough; PresenceModifierBridge)
 *   setModifierCorner   | SET_MODIFIER_CORNER | u32 id ++ f32 × 4: world-units radii
 *                       |                     |   [tl,tr,br,bl] (PresenceModifierBridge)
 *   cleanModifiers      | CLEAN_MODIFIERS     | (empty)
 *
 * ── STANDALONE COMMANDS: one invoke each ───────────────────────────────────
 * Everything whose timing is NOT the frame's — resources a later frame's delta
 * references, OS-driven resize, read-backs, exports, layer lifecycle.
 *
 *   method              | command             | payload
 *   --------------------|---------------------|----------------------------------
 *   render              | frame_commit        | body: the buffered frame (above)
 *                       |                     |   → i32: the frame's delta status, or a
 *                       |                     |   FRAME_ERROR code (terminal protocol skew)
 *   resizeSurface       | resize_surface      | { width, height } — DEVICE px (clientW/H × dpr)
 *                       |                     |   (RenderCoreCanvasEngine.applyDensity)
 *   setDebugTiles       | set_debug_tiles     | { on } — bool
 *   setPhantomCheck     | set_phantom_check   | { on } — bool
 *   registerFont        | register_font       | body: [u32 id, u32 weight,
 *                       |                     |        u32 style(italic?1:0),
 *                       |                     |        u32 flags] LE ++ ttf bytes
 *                       |                     |   flags: bit0 isFallback, bit1 isEmoji
 *   registerAsset       | register_asset      | body: [u32 id] LE ++ encoded bytes
 *   registerAssetRgba   | register_asset_rgba | body: [u32 id, u32 w, u32 h] LE ++ rgba
 *                       |                     |   w,h = pixels; rgba = w·h·4 unpremult bytes
 *   textExtents         | text_extents        | { id } → [w, h] — world-units extents
 *   layoutSnapshot      | text_layout_snapshot| { id } → ArrayBuffer
 *   readFrameMetrics    | read_frame_metrics  | (none) → 308-byte metrics buffer
 *   samplePixel         | sample_pixels       | { x, y, w:1, h:1 } → 4 RGBA bytes
 *                       |                     |   x,y = DEVICE px, top-left origin
 *   exportNode          | export_node         | { id, scale, format, quality, contentsOnly }
 *                       |                     |   → encoded raster bytes (empty = no export)
 *   exportNodePdf       | export_node_pdf     | { id, contentsOnly } → PDF bytes
 *   exportRegion        | export_region       | { viewportX, viewportY, scale, width, height,
 *                       |                     |   dpr, backgroundRgb } — an EXPLICIT camera in
 *                       |                     |   the same units as setViewport, so the bake
 *                       |                     |   ignores the on-screen viewport entirely
 *   setCanvasActive     | set_canvas_active   | { active }
 *                       |                     |   LIFECYCLE only — no geometry. The layer spans
 *                       |                     |   the window and the OS keeps it sized, so the
 *                       |                     |   webview never reports a rect (its layout trails
 *                       |                     |   a live resize). See wireCanvasActive.ts
 *
 * The three exports block their caller for as long as the job runs, but they do
 * NOT block the render thread: it holds the reply and steps the job between
 * frames, so the canvas keeps painting throughout (`native_api::step_export`).
 * ═══════════════════════════════════════════════════════════════════════════
 */
import type { RGBA } from '@repo/paint';
import {
  parseFrameMetrics,
  FRAME_METRICS_BYTES,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
import type { NativeRenderCoreHost } from '@repo/product/platform';

export type TauriInvoke = (cmd: string, args?: unknown) => Promise<unknown>;

export interface TauriHostOptions {
  invoke: TauriInvoke;
  /** Fired exactly once after the first acknowledged non-negative delta apply. */
  onReady?: () => void;
  /** Called once when IPC hard-fails so the product can surface a fatal renderer state. */
  onHostDead?: (reason: string) => void;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Coerce an invoke result (ArrayBuffer / typed array / number[]) into bytes. */
function toBytes(result: unknown): Uint8Array | null {
  if (result instanceof Uint8Array) return result;
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (ArrayBuffer.isView(result)) {
    const v = result as ArrayBufferView;
    return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  }
  if (Array.isArray(result) && result.every((n) => typeof n === 'number')) {
    return Uint8Array.from(result as number[]);
  }
  return null;
}

/** A standalone ArrayBuffer copy of a byte source (safe to hand to a parser). */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}

/** Coerce an invoke result into a `{ width, height }` pair, or null. */
function toPair(result: unknown): { width: number; height: number } | null {
  if (Array.isArray(result) && result.length >= 2) {
    const [w, h] = result;
    if (typeof w === 'number' && typeof h === 'number') return { width: w, height: h };
  }
  return null;
}

/** Prefix `header` u32 values (LE) in front of `body`. */
function withHeader(header: number[], body: Uint8Array): Uint8Array {
  const out = new Uint8Array(header.length * 4 + body.length);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < header.length; i++) dv.setUint32(i * 4, header[i]! >>> 0, true);
  out.set(body, header.length * 4);
  return out;
}

/**
 * The COALESCING identity of a queued command, or `null` when the command must
 * be delivered verbatim (a "barrier").
 *
 * WHY. Every RenderHost call is serialized through one FIFO with a single
 * request in flight, so on a pan the queue grows whenever frames are produced
 * faster than the IPC round-trip drains them — and the camera falls further
 * behind the input for as long as the gesture lasts. The fix is not a bigger
 * pipe but dropping work that is already dead: a `set_viewport` queued behind
 * three newer ones describes a camera position the user has already left.
 *
 * COALESCABLE = a total-state push where the newest call fully describes the
 * desired state. Replacing a queued push with a newer one is then
 * indistinguishable from delivering both.
 *
 * BARRIER = everything else, most importantly a `frame_commit` carrying an
 * incremental delta (dropping it loses edits forever) and the font/asset
 * registrations a later frame's delta references. `flushFrame` explicitly
 * opts an all-viewport frame into coalescing because it is total camera state.
 *
 * Outside `frame_commit`, only `resize_surface` qualifies today.
 */
function coalesceKey(cmd: string): string | null {
  return cmd === 'resize_surface' ? cmd : null;
}

/**
 * FRAME-COMMIT WIRE FORMAT — the ordered command log of ONE engine frame.
 *
 * WHY A BATCH AT ALL. Each command used to be its own IPC message, and the Rust
 * render loop arms a repaint on every message it handles, painting as soon as its
 * queue drains — which it does in the gap between two messages, since the TS
 * queue only sends the next one after the previous round-trip settles. So a frame
 * could be observed HALF-APPLIED. At the end of a drag that meant the committed
 * transform had advanced to the drop position while the gesture overlay still
 * carried the full drag delta: the node drew at `target + delta` for one frame,
 * then snapped back. Swapping the order does not help (it jumps to the START
 * position instead) — the frame has to arrive as one indivisible message.
 *
 * WHY A COMMAND LOG AND NOT A STATE SNAPSHOT. Replaying the exact call sequence
 * keeps the semantics identical to the WASM path and leaves the modifier diffing
 * where it already lives (`PresenceModifierBridge`, which deliberately avoids
 * re-sending unchanged overlays — a declarative "here is the whole modifier set"
 * frame would have to re-apply them every frame and lose that).
 *
 * LAYOUT. A 12-byte header, then `recordCount` records. The record framing
 * (`tag u8 + pad u8×3 + bodyLen u32`) mirrors the scene-delta format's record tag
 * so both wires read the same way. All little-endian.
 *
 *   header:  magic u32 'GLZF' | version u16 | recordCount u16
 *   record:  tag u8 | pad u8×3 | bodyLen u32 | body[bodyLen]
 *
 * The Rust decoder (`native_api::frame_commit`) mirrors these tags; the
 * `frame_commit_parity` guard test fails if the two drift.
 */
const FRAME_MAGIC = 0x465a4c47; // 'GLZF' read LE
const FRAME_VERSION = 1;
const FRAME_HEADER_SIZE = 12;
const FRAME_RECORD_TAG_SIZE = 8;

/** Record tags. Mirrored by the Rust decoder — keep the two in lockstep. */
const FRAME_RECORD = {
  APPLY_DELTAS: 1,
  SET_VIEWPORT: 2,
  SET_CHROME: 3,
  SET_BACKGROUND: 4,
  SET_MODIFIER: 5,
  SET_MODIFIER_BOX: 6,
  SET_MODIFIER_CORNER: 7,
  CLEAN_MODIFIERS: 8,
} as const;

/** Frame-decoder failures. Mirrored by Rust's `FRAME_ERR_*` constants. */
const FRAME_ERROR = {
  MAGIC: -20,
  VERSION: -21,
  TRUNCATED: -22,
  UNKNOWN_TAG: -23,
  BODY_LEN: -24,
} as const;

const FRAME_ERROR_STATUSES = new Set<number>(Object.values(FRAME_ERROR));

/** Accept only the integer JSON number promised by the Tauri command. */
function frameReplyStatus(reply: unknown): number | null {
  return typeof reply === 'number' && Number.isInteger(reply) ? reply : null;
}

/** One buffered per-frame command. */
interface FrameRecord {
  tag: number;
  body: Uint8Array;
}

/** Pack f32 values into a fresh little-endian body. */
function f32Body(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setFloat32(i * 4, v, true));
  return out;
}

/** Pack a u32 id followed by f32 values (the modifier record shape). */
function idF32Body(id: number, values: readonly number[]): Uint8Array {
  const out = new Uint8Array(4 + values.length * 4);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, id >>> 0, true);
  values.forEach((v, i) => dv.setFloat32(4 + i * 4, v, true));
  return out;
}

/** Pack u32 values into a fresh little-endian body. */
function u32Body(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setUint32(i * 4, v >>> 0, true));
  return out;
}

/** Serialize a frame's buffered records into one `frame_commit` body. */
function encodeFrame(records: readonly FrameRecord[]): Uint8Array {
  const total = records.reduce(
    (n, r) => n + FRAME_RECORD_TAG_SIZE + r.body.length,
    FRAME_HEADER_SIZE,
  );
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, FRAME_MAGIC, true);
  dv.setUint16(4, FRAME_VERSION, true);
  dv.setUint16(6, records.length, true);
  // Bytes 8..12 are reserved padding, keeping the header a round 12 like the
  // scene delta's and every record body 4-byte aligned.
  let off = FRAME_HEADER_SIZE;
  for (const record of records) {
    dv.setUint8(off, record.tag);
    dv.setUint32(off + 4, record.body.length, true);
    out.set(record.body, off + FRAME_RECORD_TAG_SIZE);
    off += FRAME_RECORD_TAG_SIZE + record.body.length;
  }
  return out;
}

/** An all-zero metrics snapshot — the read-back value returned on a cache miss. */
const ZERO_FRAME_METRICS: FrameMetricsSnapshot = parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BYTES));

export function createTauriRenderCoreHost(
  opts: TauriHostOptions,
): NativeRenderCoreHost {
  const { invoke, onReady, onHostDead } = opts;

  let dead = false;
  let disposed = false;
  let ready = false;
  const hostClosed = Symbol('host closed');

  // Tauri dispatches async commands independently; Rust blocking-pool scheduling
  // and mutex acquisition therefore cannot preserve the order TS issued them.
  // This single FIFO is the protocol sequencer for every RenderHost-bound call.
  // Starting the first item synchronously preserves fire-and-forget latency;
  // later items start only after its request/reply has settled.
  type PendingInvoke = {
    cmd: string;
    args: unknown;
    /** Coalescing identity — see {@link coalesceKey}. `null` = barrier. */
    key: string | null;
    promise: Promise<unknown>;
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  };
  const pendingInvokes: PendingInvoke[] = [];
  let invokeRunning = false;
  function drainInvokes(): void {
    if (invokeRunning) return;
    let next = pendingInvokes.shift();
    while (next && dead) {
      next.reject(hostClosed);
      next = pendingInvokes.shift();
    }
    if (!next) return;
    invokeRunning = true;
    const request = next.args === undefined ? invoke(next.cmd) : invoke(next.cmd, next.args);
    request.then(next.resolve, next.reject).finally(() => {
      invokeRunning = false;
      drainInvokes();
    });
  }
  function orderedInvoke(
    cmd: string,
    args?: unknown,
    explicitKey?: string | null,
  ): Promise<unknown> {
    if (dead) return Promise.reject(hostClosed);
    const key = explicitKey === undefined ? coalesceKey(cmd) : explicitKey;
    if (key !== null) {
      // Scan back for a queued push this one supersedes. Entries still in
      // `pendingInvokes` have NOT been sent (`drainInvokes` shifts before it
      // invokes), so rewriting their args is safe.
      for (let i = pendingInvokes.length - 1; i >= 0; i--) {
        const queued = pendingInvokes[i]!;
        if (queued.key === key) {
          queued.args = args;
          // Both callers observe the surviving request's real outcome. This is
          // important for frame reply validation: a replaced camera frame is
          // skipped, not acknowledged with a fabricated `undefined` status.
          return queued.promise;
        }
        // A barrier ahead of us: collapsing past it would reorder this push
        // BEFORE a command that must observe the intermediate state.
        if (queued.key === null) break;
      }
    }
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    pendingInvokes.push({ cmd, args, key, promise, resolve, reject });
    drainInvokes();
    return promise;
  }

  function cancelPendingInvokes(): void {
    for (const pending of pendingInvokes.splice(0)) pending.reject(hostClosed);
  }

  function isHostAlive(): boolean {
    return !dead;
  }

  /** Latch dead + fire `onHostDead` exactly once (the fatal-IPC path). */
  function latchDead(reason: string): void {
    if (dead) return;
    dead = true;
    cancelPendingInvokes();
    // A frame buffered but never shipped must not strand the engine's delta
    // promises. `0` matches the dead-path contract (a no-op success, never a
    // negative that would re-arm a BULK against a dead transport).
    abandonFrame(0);
    onHostDead?.(reason);
  }

  /** Issue a fire-and-forget void command; the first rejection latches dead. */
  function fireVoid(cmd: string, args?: unknown): void {
    if (dead) return;
    void orderedInvoke(cmd, args).catch((err) => latchDead(`${cmd}: ${errMessage(err)}`));
  }

  // ── read-back caches (invalidated wholesale on every applyDeltas) ──────────
  const extentsCache = new Map<number, { width: number; height: number } | null>();
  const snapshotCache = new Map<number, Uint8Array | null>();
  let frameMetricsCache: FrameMetricsSnapshot | null = null;
  const inflight = new Set<string>();
  let epoch = 0;

  function invalidateCaches(): void {
    epoch++;
    extentsCache.clear();
    snapshotCache.clear();
    // frameMetricsCache is DELIBERATELY NOT cleared here: frame metrics change
    // per RENDER, not per delta. Invalidating on every `applyDeltas` would leave
    // the HUD reading the zero-singleton almost always. Metrics self-refresh on
    // each `readFrameMetrics()` call (below) at the poll cadence instead.
  }

  // ── frame buffer (see the FRAME-COMMIT WIRE FORMAT doc above) ──────────────
  // The engine drives a frame as a sequence of pushes ending in `render()`. We
  // accumulate them here and ship the whole frame on that `render()`, so the
  // render thread can never observe a partially-applied frame.
  let frameRecords: FrameRecord[] = [];
  /**
   * Resolvers for `applyDeltas` promises buffered into the CURRENT frame. The
   * engine tracks each one for its delta-recovery ladder, so a buffered delta
   * must still settle — it does, from the frame reply (or with `0` if the host
   * dies or is torn down first, matching the dead-path contract).
   */
  let pendingFrameDeltas: Array<(status: number) => void> = [];

  function bufferFrameRecord(tag: number, body: Uint8Array): void {
    if (dead) return;
    frameRecords.push({ tag, body });
  }

  /** Settle every buffered delta promise and drop the frame. */
  function abandonFrame(status: number): void {
    const resolvers = pendingFrameDeltas;
    frameRecords = [];
    pendingFrameDeltas = [];
    for (const resolve of resolvers) resolve(status);
  }

  /**
   * Ship the buffered frame as ONE `frame_commit`. A frame that pushed no state
   * (the engine's per-frame dedup makes this the steady state on a settled
   * canvas) sends nothing rather than an empty round-trip.
   */
  function flushFrame(): void {
    if (dead || frameRecords.length === 0) {
      // Nothing to send, but any buffered delta promise must still settle.
      if (pendingFrameDeltas.length > 0) abandonFrame(0);
      return;
    }
    const frameKey = frameRecords.every((record) => record.tag === FRAME_RECORD.SET_VIEWPORT)
      ? 'frame_commit:viewport'
      : null;
    const body = encodeFrame(frameRecords);
    const resolvers = pendingFrameDeltas;
    frameRecords = [];
    pendingFrameDeltas = [];
    void orderedInvoke('frame_commit', body, frameKey).then(
      (r) => {
        if (!isHostAlive()) {
          for (const resolve of resolvers) resolve(0);
          return;
        }
        // Frame-decoder failures are terminal protocol skew/corruption, not delta
        // rejections. Resolving them as a delta status would make the engine
        // retry BULK forever against a decoder that cannot read the envelope.
        const status = frameReplyStatus(r);
        if (status === null) {
          latchDead(`frame_commit: invalid frame reply ${String(r)}`);
          for (const resolve of resolvers) resolve(0);
          return;
        }
        if (FRAME_ERROR_STATUSES.has(status)) {
          latchDead(`frame_commit: frame protocol status ${status}`);
          for (const resolve of resolvers) resolve(0);
          return;
        }
        // Otherwise the reply is the frame's delta status: the FIRST rejecting
        // code, else 0 (the Rust decoder's contract). Every delta buffered into
        // this frame settles on it.
        if (status >= 0 && !ready) {
          ready = true;
          onReady?.();
        }
        for (const resolve of resolvers) resolve(status);
      },
      (err) => {
        if (err === hostClosed) {
          for (const resolve of resolvers) resolve(0);
          return;
        }
        latchDead(`frame_commit: ${errMessage(err)}`);
        for (const resolve of resolvers) resolve(-100);
      },
    );
  }

  /** Background refresh for a read key, deduped in-flight and epoch-guarded. */
  function refresh(key: string, run: (isRefreshCurrent: () => boolean) => Promise<void>): void {
    if (dead || inflight.has(key)) return;
    inflight.add(key);
    const startEpoch = epoch;
    void run(() => isHostAlive() && startEpoch === epoch)
      .catch(() => {
        /* a read failure is non-fatal — the next frame re-polls */
      })
      .finally(() => inflight.delete(key));
  }

  return {
    // ── delta channel ───────────────────────────────────────────────────────
    applyDeltas(buf: ArrayBuffer): number | Promise<number> {
      // Dead → resolved 0 (no-op success). Bounded-recovery contract: never
      // return a negative/rejected code once dead, or the engine re-arms BULK
      // every frame. The scene stops updating; onHostDead surfaces the failure.
      if (dead) return 0;
      invalidateCaches();
      // Buffered into the frame, NOT sent now — the status arrives with the
      // frame reply (see `flushFrame`).
      bufferFrameRecord(FRAME_RECORD.APPLY_DELTAS, new Uint8Array(buf));
      return new Promise<number>((resolve) => {
        pendingFrameDeltas.push(resolve);
      });
    },

    // ── per-frame state channel (buffered into the frame) ────────────────────
    setViewport(x, y, scale, w, h, dpr): void {
      bufferFrameRecord(FRAME_RECORD.SET_VIEWPORT, f32Body([x, y, scale, w, h, dpr]));
    },
    setChrome(bytes): void {
      bufferFrameRecord(FRAME_RECORD.SET_CHROME, bytes);
    },
    setBackground(bgColor, dotColor, pattern): void {
      bufferFrameRecord(FRAME_RECORD.SET_BACKGROUND, u32Body([bgColor, dotColor, pattern]));
    },
    setModifier(id, tx, ty): void {
      bufferFrameRecord(FRAME_RECORD.SET_MODIFIER, idF32Body(id, [tx, ty]));
    },
    setModifierBox(id, x, y, w, h, rotation): void {
      bufferFrameRecord(FRAME_RECORD.SET_MODIFIER_BOX, idF32Body(id, [x, y, w, h, rotation]));
    },
    setModifierCorner(id, r0, r1, r2, r3): void {
      bufferFrameRecord(FRAME_RECORD.SET_MODIFIER_CORNER, idF32Body(id, [r0, r1, r2, r3]));
    },
    cleanModifiers(): void {
      bufferFrameRecord(FRAME_RECORD.CLEAN_MODIFIERS, new Uint8Array(0));
    },

    // ── out-of-band commands (NOT part of a frame) ───────────────────────────
    // The surface size is OS-driven since the full-window layer landed: it must
    // repaint DURING a window drag rather than wait for a TS frame.
    resizeSurface(width, height): void {
      fireVoid('resize_surface', { width, height });
    },
    setDebugTiles(on): void {
      fireVoid('set_debug_tiles', { on });
    },
    setPhantomCheck(on): void {
      fireVoid('set_phantom_check', { on });
    },
    registerFont(fontId, bytes, fontOpts): void {
      const flags = (fontOpts.isFallback ? 0b01 : 0) | (fontOpts.isEmoji ? 0b10 : 0);
      fireVoid(
        'register_font',
        withHeader([fontId, fontOpts.weight, fontOpts.italic ? 1 : 0, flags], bytes),
      );
    },
    registerAsset(assetId, bytes): void {
      fireVoid('register_asset', withHeader([assetId], bytes));
    },
    registerAssetRgba(assetId, rgba, width, height): void {
      fireVoid('register_asset_rgba', withHeader([assetId, width, height], rgba));
    },

    // ── frame boundary ───────────────────────────────────────────────────────
    /**
     * The engine's end-of-frame call. On the WASM host this is where the core
     * actually paints; here it is the FRAME BOUNDARY — the buffered per-frame
     * commands ship as one `frame_commit` and the native loop paints on its own
     * schedule once it has applied them. Returns `0` (Full) as before: the native
     * loop owns its own timeslicing, so there is no Partial to report back.
     */
    render(): number {
      flushFrame();
      return 0;
    },
    isContextLost(): boolean {
      return false;
    },

    // ── value read-backs (cache + background refresh) ────────────────────────
    textExtents(nodeId): { width: number; height: number } | null {
      if (extentsCache.has(nodeId)) return extentsCache.get(nodeId) ?? null;
      refresh(`extents:${nodeId}`, async (isCurrent) => {
        const r = await orderedInvoke('text_extents', { id: nodeId });
        if (isCurrent()) extentsCache.set(nodeId, toPair(r));
      });
      return null;
    },
    layoutSnapshot(nodeId): Uint8Array | null {
      if (snapshotCache.has(nodeId)) return snapshotCache.get(nodeId) ?? null;
      refresh(`snapshot:${nodeId}`, async (isCurrent) => {
        const r = await orderedInvoke('text_layout_snapshot', { id: nodeId });
        if (isCurrent()) snapshotCache.set(nodeId, toBytes(r));
      });
      return null;
    },
    readFrameMetrics(): FrameMetricsSnapshot {
      // Return the cached snapshot AND re-fire a refresh on EVERY call: metrics
      // live outside the per-delta epoch (they change per render), so the cache
      // survives `invalidateCaches()` and self-updates at the HUD's poll cadence.
      // Dedup keeps it to one in-flight invoke at a time; the refresh guard
      // prevents a late completion from writing across invalidation or teardown.
      refresh('frame_metrics', async (isRefreshCurrent) => {
        const r = await orderedInvoke('read_frame_metrics');
        const bytes = toBytes(r);
        if (bytes && isRefreshCurrent()) {
          frameMetricsCache = parseFrameMetrics(toArrayBuffer(bytes));
        }
      });
      return frameMetricsCache ?? ZERO_FRAME_METRICS;
    },
    samplePixel(x, y): Promise<RGBA | null> | null {
      // Eyedropper read — async, returned directly. A failure is non-fatal (it
      // does NOT latch dead: a bad pixel read shouldn't kill the whole host).
      if (dead) return null;
      return orderedInvoke('sample_pixels', { x: Math.round(x), y: Math.round(y), w: 1, h: 1 }).then(
        (r) => {
          if (!isHostAlive()) return null;
          const bytes = toBytes(r);
          if (!bytes || bytes.length < 4) return null;
          return { r: bytes[0]! / 255, g: bytes[1]! / 255, b: bytes[2]! / 255, a: bytes[3]! / 255 };
        },
        () => null,
      );
    },

    // ── raster export (X2 — native parity) ───────────────────────────────────
    // Async `export_node` over IPC — the wasm host's sync `rasterExport`
    // (pointer + HEAPU8) has no native counterpart (no shared heap), so
    // `RenderCoreCanvasEngine.getExportChannel` builds an ASYNC `ExportChannel`
    // over this. A failure is non-fatal (does NOT latch dead — mirrors
    // `samplePixel`; export is a one-shot user action, not a render fault).
    asyncRasterExport: {
      exportNode(id, scale, format, quality, contentsOnly): Promise<Uint8Array | null> {
        if (dead) return Promise.resolve(null);
        return orderedInvoke('export_node', { id, scale, format, quality, contentsOnly }).then(
          (r) => {
            if (!isHostAlive()) return null;
            const bytes = toBytes(r);
            return bytes && bytes.length > 0 ? bytes : null;
          },
          () => null,
        );
      },
      // Vector PDF uses the native counterpart of the wasm `_export_node_pdf`
      // FFI. Resolution-independent, so no scale/format/quality. Same non-fatal
      // failure model as `exportNode` (null, never a dead-latch).
      exportNodePdf(id, contentsOnly): Promise<Uint8Array | null> {
        if (dead) return Promise.resolve(null);
        return orderedInvoke('export_node_pdf', { id, contentsOnly }).then(
          (r) => {
            if (!isHostAlive()) return null;
            const bytes = toBytes(r);
            return bytes && bytes.length > 0 ? bytes : null;
          },
          () => null,
        );
      },
      // Region bake: an EXPLICIT world-to-screen camera instead of a node id, so
      // the result ignores the on-screen viewport and live gesture overlays —
      // this is what the workspace-preview bake goes through. Same non-fatal
      // failure model as the two above (null, never a dead-latch); `background`
      // rides as `backgroundRgb` to reach the Rust `background_rgb` param.
      exportRegion(
        viewportX,
        viewportY,
        scale,
        width,
        height,
        dpr,
        background,
      ): Promise<Uint8Array | null> {
        if (dead) return Promise.resolve(null);
        return orderedInvoke('export_region', {
          viewportX,
          viewportY,
          scale,
          width,
          height,
          dpr,
          backgroundRgb: background,
        }).then(
          (r) => {
            if (!isHostAlive()) return null;
            const bytes = toBytes(r);
            return bytes && bytes.length > 0 ? bytes : null;
          },
          () => null,
        );
      },
    },

    // ── native layer lifecycle ───────────────────────────────────────────────
    setCanvasActive(active): void {
      if (disposed) return;
      // EXEMPT from the dead-latch no-op (unlike every other void method):
      // `set_canvas_active` touches ONLY the injected `CAMetalLayer` on the main
      // thread — it never reaches the RenderHost — so it stays VALID after
      // render-thread death. The dispose `false` must still reach native, or a
      // stale Metal frame remains visible after renderer death.
      // Rejections are caught + ignored so a fully-dead IPC can't throw; it never
      // latches dead (the latch is already set on that path, and a layer
      // visibility failure isn't a render fault).
      void invoke('set_canvas_active', { active }).catch(() => {
        /* layer visibility is main-thread-only; a dead IPC just means no update */
      });
    },

    // ── teardown ─────────────────────────────────────────────────────────────
    teardown(): void {
      // Latch dead WITHOUT firing onHostDead — this is a deliberate shutdown,
      // not a fault, so it must not trigger the mount chain's fatal handler.
      if (disposed) return;
      disposed = true;
      dead = true;
      cancelPendingInvokes();
      abandonFrame(0);
      extentsCache.clear();
      snapshotCache.clear();
      frameMetricsCache = null;
      inflight.clear();
    },
  };
}
