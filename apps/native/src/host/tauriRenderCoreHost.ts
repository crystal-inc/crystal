/**
 * `TauriRenderCoreHost` — the IPC transport implementation of `RenderCoreHost`
 * (`@repo/renderer`) that drives the NATIVE Metal
 * render-core across the Tauri v2 command boundary. The `RenderCoreCanvasEngine`
 * engine holds this instead of the in-process WASM handle; every method it calls
 * becomes a Tauri `invoke(...)`.
 *
 * DESIGN (mirrors the Rust `RenderHost`):
 *   - VOID methods are FIRE-AND-FORGET — `invoke` is issued synchronously and the
 *     returned promise is NOT awaited. The FIRST rejection LATCHES the host DEAD:
 *     `onHostDead(reason)` fires ONCE and every later call is a no-op. The mount
 *     (`useCanvasEngine`) uses `onHostDead` to surface a fatal renderer state.
 *   - `applyDeltas` returns the invoke promise mapped to render-core's i32 status:
 *     resolve → `Number(result)`, reject → latch dead + `-100`. CRUCIAL bounded
 *     contract: once DEAD, `applyDeltas` returns a resolved
 *     `0` (no-op success) — NOT a rejection or a negative code — so the engine's
 *     `recoverFromLateDeltaError` does NOT re-arm a BULK every frame against a
 *     permanently-failing transport; it idles while `onHostDead` surfaces the
 *     terminal renderer failure.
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
 *   - `setCanvasRect` is EXEMPT from the dead-latch no-op: it touches only the
 *     injected `CAMetalLayer` on the main thread (never the RenderHost), so it
 *     stays valid after render-thread death — the dispose zero-rect must still
 *     reach native or a stale Metal frame remains visible after renderer death.
 *   - `render` never invokes (the native side self-schedules its own frame loop);
 *     `isContextLost` is always false (no GL context to lose on the TS side).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * COMMAND PROTOCOL (the Rust side implements the same names and layouts)
 * ═══════════════════════════════════════════════════════════════════════════
 * Command names are the wasm export names WITHOUT the leading underscore
 * (snake_case). Binary payloads travel as the raw invoke BODY (a `Uint8Array` —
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
 *   method              | command             | payload
 *   --------------------|---------------------|----------------------------------
 *   applyDeltas         | apply_deltas        | body: delta bytes
 *   setChrome           | set_chrome          | body: chrome bytes
 *   setViewport         | set_viewport        | { x, y, scale, w, h, dpr }
 *                       |                     |   x,y = WORLD-units pan (screen px ÷ scale);
 *                       |                     |   scale = unitless zoom; w,h = DEVICE px
 *                       |                     |   (canvas.width/height); dpr = devicePixelRatio.
 *                       |                     |   (RenderCoreCanvasEngine.pushCamera, L1173-1175)
 *   resizeSurface       | resize_surface      | { width, height } — DEVICE px (clientW/H × dpr)
 *                       |                     |   (RenderCoreCanvasEngine.applyDensity, L294-303)
 *   setBackground       | set_background      | { bgColor, dotColor, pattern }
 *                       |                     |   bgColor,dotColor = 0xRRGGBB u32; pattern u32
 *                       |                     |   = 1 plain / 0 dots (RenderCoreCanvasEngine L955)
 *   setModifier         | set_modifier        | { id, tx, ty } — tx,ty = WORLD-units LOCAL delta
 *                       |                     |   (PresenceModifierBridge L287-289)
 *   setModifierBox      | set_modifier_box    | { id, x, y, w, h, rotation }
 *                       |                     |   x,y,w,h = LOCAL world-units box; rotation = DEGREES
 *                       |                     |   (engine passthrough; PresenceModifierBridge L16,L305)
 *   setModifierCorner   | set_modifier_corner | { id, r0, r1, r2, r3 } — world-units radii
 *                       |                     |   [tl,tr,br,bl] (PresenceModifierBridge L276)
 *   cleanModifiers      | clean_modifiers     | (none)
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
 *   setCanvasRect       | set_canvas_rect     | { x, y, w, h, dpr, viewportH }
 *                       |                     |   viewportH = window.innerHeight CSS px — the
 *                       |                     |   native FLIP anchors to the WEBVIEW bottom, not
 *                       |                     |   the window content view, which is taller by the
 *                       |                     |   macOS title-bar band)
 *                       |                     |   x,y,w,h = CSS px (getBoundingClientRect);
 *                       |                     |   dpr = devicePixelRatio (see wireCanvasRect.ts)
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

/** An all-zero metrics snapshot — the read-back value returned on a cache miss. */
const ZERO_FRAME_METRICS: FrameMetricsSnapshot = parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BYTES));

export function createTauriRenderCoreHost(
  opts: TauriHostOptions,
): NativeRenderCoreHost {
  const { invoke, onHostDead } = opts;

  let dead = false;
  let disposed = false;
  let generation = 0;
  const hostClosed = Symbol('host closed');

  // Tauri dispatches async commands independently; Rust blocking-pool scheduling
  // and mutex acquisition therefore cannot preserve the order TS issued them.
  // This single FIFO is the protocol sequencer for every RenderHost-bound call.
  // Starting the first item synchronously preserves fire-and-forget latency;
  // later items start only after its request/reply has settled.
  type PendingInvoke = {
    cmd: string;
    args: unknown;
    generation: number;
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
  };
  const pendingInvokes: PendingInvoke[] = [];
  let invokeRunning = false;
  function drainInvokes(): void {
    if (invokeRunning) return;
    let next = pendingInvokes.shift();
    while (next && (dead || next.generation !== generation)) {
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
  function orderedInvoke(cmd: string, args?: unknown): Promise<unknown> {
    if (dead) return Promise.reject(hostClosed);
    return new Promise((resolve, reject) => {
      pendingInvokes.push({ cmd, args, generation, resolve, reject });
      drainInvokes();
    });
  }

  function cancelPendingInvokes(): void {
    for (const pending of pendingInvokes.splice(0)) pending.reject(hostClosed);
  }

  function isCurrent(startGeneration: number): boolean {
    return !dead && startGeneration === generation;
  }

  /** Latch dead + fire `onHostDead` exactly once (the fatal-IPC path). */
  function latchDead(reason: string): void {
    if (dead) return;
    dead = true;
    generation++;
    cancelPendingInvokes();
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

  /** Background refresh for a read key, deduped in-flight and epoch-guarded. */
  function refresh(key: string, run: (isRefreshCurrent: () => boolean) => Promise<void>): void {
    if (dead || inflight.has(key)) return;
    inflight.add(key);
    const startEpoch = epoch;
    const startGeneration = generation;
    void run(() => isCurrent(startGeneration) && startEpoch === epoch)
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
      const startGeneration = generation;
      return orderedInvoke('apply_deltas', new Uint8Array(buf)).then(
        (r) => (isCurrent(startGeneration) ? Number(r) : 0),
        (err) => {
          if (err === hostClosed) return 0;
          latchDead(`apply_deltas: ${errMessage(err)}`);
          return -100;
        },
      );
    },

    // ── fire-and-forget void channel ─────────────────────────────────────────
    setViewport(x, y, scale, w, h, dpr): void {
      fireVoid('set_viewport', { x, y, scale, w, h, dpr });
    },
    resizeSurface(width, height): void {
      fireVoid('resize_surface', { width, height });
    },
    setChrome(bytes): void {
      fireVoid('set_chrome', bytes);
    },
    setBackground(bgColor, dotColor, pattern): void {
      fireVoid('set_background', { bgColor, dotColor, pattern });
    },
    setModifier(id, tx, ty): void {
      fireVoid('set_modifier', { id, tx, ty });
    },
    setModifierBox(id, x, y, w, h, rotation): void {
      fireVoid('set_modifier_box', { id, x, y, w, h, rotation });
    },
    setModifierCorner(id, r0, r1, r2, r3): void {
      fireVoid('set_modifier_corner', { id, r0, r1, r2, r3 });
    },
    cleanModifiers(): void {
      fireVoid('clean_modifiers');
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

    // ── render loop / context (native self-schedules) ────────────────────────
    render(): number {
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
      const startGeneration = generation;
      return orderedInvoke('sample_pixels', { x: Math.round(x), y: Math.round(y), w: 1, h: 1 }).then(
        (r) => {
          if (!isCurrent(startGeneration)) return null;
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
        const startGeneration = generation;
        return orderedInvoke('export_node', { id, scale, format, quality, contentsOnly }).then(
          (r) => {
            if (!isCurrent(startGeneration)) return null;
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
        const startGeneration = generation;
        return orderedInvoke('export_node_pdf', { id, contentsOnly }).then(
          (r) => {
            if (!isCurrent(startGeneration)) return null;
            const bytes = toBytes(r);
            return bytes && bytes.length > 0 ? bytes : null;
          },
          () => null,
        );
      },
    },

    // ── native layer geometry ────────────────────────────────────────────────
    setCanvasRect(x, y, w, h, dpr, viewportH): void {
      if (disposed) return;
      // EXEMPT from the dead-latch no-op (unlike every other void method):
      // `set_canvas_rect` touches ONLY the injected `CAMetalLayer` on the main
      // thread — it never reaches the RenderHost — so it stays VALID after
      // render-thread death. The dispose zero-rect must still reach native, or a
      // stale Metal frame remains visible after renderer death.
      // Rejections are caught + ignored so a fully-dead IPC can't throw; it never
      // latches dead (the latch is already set on that path, and a layer-geometry
      // failure isn't a render fault).
      void invoke('set_canvas_rect', { x, y, w, h, dpr, viewportH }).catch(() => {
        /* layer geometry is main-thread-only; a dead IPC just means no update */
      });
    },

    // ── teardown ─────────────────────────────────────────────────────────────
    teardown(): void {
      // Latch dead WITHOUT firing onHostDead — this is a deliberate shutdown,
      // not a fault, so it must not trigger the mount chain's fatal handler.
      if (disposed) return;
      disposed = true;
      dead = true;
      generation++;
      cancelPendingInvokes();
      extentsCache.clear();
      snapshotCache.clear();
      frameMetricsCache = null;
      inflight.clear();
    },
  };
}
