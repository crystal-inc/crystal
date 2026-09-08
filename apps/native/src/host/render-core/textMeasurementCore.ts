/**
 * The native shell's TEXT-SIZING AUTHORITY (CRY-165, Task 4).
 *
 * ## Why the native host needs a second render-core at all
 *
 * Scene Geometry sizes a text node from `TextLayoutMetricsProvider`, and that
 * provider must answer SYNCHRONOUSLY: the box has to be right in the frame the
 * edit lands, not the one after it. On web that is free — render-core is wasm,
 * in-process, and the same instance paints. On native it is not: render-core
 * runs on a Metal render thread, and Tauri v2 has no synchronous JS→Rust call
 * (`invoke` is a `Promise` at both the public API and the transport). Without a
 * synchronous answer the geometry stage installs NO provider, skips text
 * entirely, and a click-created text node — seeded at `0 × 0` and exempt from
 * degenerate-node cleanup because text is content-driven — stays `0 × 0`
 * forever.
 *
 * Every way of making the painting core answer in time was examined and
 * rejected on evidence, not difficulty: a synchronous XHR over a custom URI
 * scheme deadlocks against `WKURLSchemeHandler`'s main-thread handler and, even
 * where it did not, would block the UI thread for up to a frame per measured
 * node; `SharedArrayBuffer` + `Atomics.wait()` bridges frontend contexts only,
 * never JS↔Rust, and throws on the main thread by spec. A warmed asynchronous
 * cache — what {@link NativeReadCache} does for `textExtents` / `layoutSnapshot`
 * — is exactly the one-frame-late readback this work removed, so metrics must
 * never be routed through it.
 *
 * What is left is the one thing that IS synchronous inside a webview: a second
 * instance of the same Rust, compiled to wasm, loaded in-process. It measures.
 * It never paints. Metal keeps painting.
 *
 * ## Why it needs no GL context
 *
 * `RenderState::text_layout_metrics` borrows exactly one thing from the render
 * state — the FONT STORE. It reads no shape, no layout cache and no painted
 * surface. So this instance does not call `init_gl`, holds no WebGL context and
 * wraps no surface; it reaches render-core's `measure_text_layout_payload`
 * through the surfaceless `_measure_*` exports instead. That is not only
 * cheaper: a WebGL context can be LOST, and sizing text must not be able to
 * fail for a reason that has nothing to do with text.
 *
 * ## What makes the two cores agree
 *
 * Same Rust and the same font bytes. The Rust half is pinned by render-core's
 * `text_layout_metrics.rs`, which holds this measurement path byte-for-byte
 * against the live Metal `RenderHost`. The font half is structural rather than
 * disciplined: `TauriRenderCoreHost.registerFont` is the ONE place font bytes
 * enter the native host (the renderer's `fontPushChannel` is the only caller of
 * `core.registerFont` in that package), and it feeds both cores from that
 * single call. A future font path cannot feed one and starve the other without
 * going through that method.
 */
import { registerFont as pushFont } from '@repo/renderer/render-core/channels/registerFont';
import {
  createRenderCoreTextLayoutMetricsTransport,
  createRenderCoreTextLayoutSnapshotTransport,
  type TextLayoutMetricsTransport,
  type TextLayoutSnapshotTransport,
} from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';

/**
 * The surfaceless measurement exports, and NOTHING else the module offers.
 *
 * Narrow on purpose: this handle must not be able to paint, register a scene, or
 * acquire a surface even by accident, because the moment it could, "the native
 * shell holds a measurement instance" would stop being true by construction.
 *
 * Pinned against the Rust `#[no_mangle]` signatures by render-core's
 * `tests/wasm_exports_consistency.rs`. Nothing in the TypeScript toolchain
 * catches a renamed wasm export — the call is simply `undefined` at runtime, and
 * on native these three are the only thing sizing text.
 */
export interface RenderCoreTextMeasurementExports {
  /** Register one physical face into the measurement font store. */
  _measure_register_font(
    familyId: number,
    faceId: number,
    ptr: number,
    len: number,
    weight: number,
    style: number,
    flags: number,
  ): void;
  /**
   * Measure the TEXT delta section at `ptr`/`len` against a box and return a
   * pointer to the encoded record, or 0 when the payload could not be decoded.
   */
  _measure_text_layout_metrics(
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ): number;
  /** Byte length of the LAST measurement. Read it AFTER, never before. */
  _measure_text_layout_metrics_len(): number;
  _measure_text_layout_snapshot(
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ): number;
  _measure_text_layout_snapshot_len(): number;
  _malloc(n: number): number;
  _free(p: number): void;
  HEAPU8: Uint8Array;
}

/** One buffered face, replayed in arrival order once the module resolves. */
interface PendingFont {
  readonly familyId: number;
  readonly faceId: number;
  readonly bytes: Uint8Array;
  readonly opts: {
    weight: number;
    italic: boolean;
    isFallback?: boolean;
    isEmoji?: boolean;
  };
}

export interface NativeTextMeasurementCore {
  /**
   * Push a face into the measurement store. Safe to call before the module has
   * loaded: the push is buffered and replayed, in order, on arrival. Ordering
   * is what makes the replay faithful — a re-registration REPLACES a face, so
   * the last push for a key must stay last.
   */
  registerFont(
    familyId: number,
    faceId: number,
    bytes: Uint8Array,
    opts: {
      weight: number;
      italic: boolean;
      isFallback?: boolean;
      isEmoji?: boolean;
    },
  ): void;
  /**
   * The synchronous measurement transport handed to
   * `RenderCoreHost.textLayoutMetrics`. Returns `null` before the module has
   * loaded and after teardown — which the channel above turns into
   * `TextLayoutMetricsError`, and Scene Geometry into "leave this box alone
   * this frame". Never a zero-sized or estimated record.
   */
  readonly textLayoutMetrics: TextLayoutMetricsTransport;
  /** Canonical occurrence positions from this same surfaceless font store. */
  readonly textLayoutSnapshot: TextLayoutSnapshotTransport;
  /**
   * Resolves when the module is loaded and every buffered face is resident, or
   * REJECTS when it cannot load — including when it simply never arrives, which
   * is bounded rather than waited on forever. The native mount awaits it before
   * starting the engine, so geometry never runs a frame without its text
   * authority; the buffering above exists so that guarantee is belt-and-braces
   * rather than the only thing between a user and a `0 × 0` text node.
   *
   * A METHOD, not a promise property. The load starts at construction either
   * way, but the promise that can REJECT — and the timer bounding it — is minted
   * on the first call and memoized after, so a core nobody asks (every test
   * double of the native host) holds nothing whose rejection could surface as an
   * unhandled rejection in an unrelated run.
   */
  whenReady(): Promise<void>;
  /** Drop the module handle. Later calls are inert. Idempotent. */
  teardown(): void;
}

/**
 * Adapt the measurement exports to the shape the renderer's shared font push
 * and metrics transport expect.
 *
 * Reusing those two rather than restating them is the point: the wasm heap
 * dance (`_malloc` → `HEAPU8.set` → call → copy out → `_free`), the flag
 * packing, and the `_len`-AFTER-the-call order contract are the module's
 * properties, not the web host's, and a second hand-written copy of them here
 * is exactly how the two hosts would drift. `HEAPU8` is read through a GETTER
 * because emscripten REPLACES the typed array on memory growth — a captured
 * reference would silently address a detached buffer.
 */
function adaptForSharedChannels(exports: RenderCoreTextMeasurementExports): {
  font: Parameters<typeof pushFont>[0];
  metrics: Parameters<typeof createRenderCoreTextLayoutMetricsTransport>[0];
} {
  const heap = {
    _malloc: (n: number) => exports._malloc(n),
    _free: (p: number) => exports._free(p),
    get HEAPU8(): Uint8Array {
      return exports.HEAPU8;
    },
  };
  return {
    font: {
      ...heap,
      _register_font: (familyId, faceId, ptr, len, weight, style, flags) =>
        exports._measure_register_font(
          familyId,
          faceId,
          ptr,
          len,
          weight,
          style,
          flags,
        ),
      // Present because the shared push channel's type names it; the
      // measurement store has no unregister and never needs one — a face is
      // replaced by re-registering it.
      _unregister_font: () => {},
    },
    metrics: {
      ...heap,
      _text_layout_metrics: (ptr, len, boxW, boxH, revision) =>
        exports._measure_text_layout_metrics(ptr, len, boxW, boxH, revision),
      _text_layout_metrics_len: () => exports._measure_text_layout_metrics_len(),
      _text_layout_payload_snapshot: (ptr, len, boxW, boxH, revision) =>
        exports._measure_text_layout_snapshot(
          ptr,
          len,
          boxW,
          boxH,
          revision,
        ),
      _text_layout_payload_snapshot_len: () =>
        exports._measure_text_layout_snapshot_len(),
    },
  };
}

/**
 * How the wasm module is obtained. Defaulted to the real dynamic import and
 * injectable so a test can drive the buffering/teardown contract without an 11 MB
 * artifact and an emscripten runtime.
 */
export type RenderCoreMeasurementModuleLoader =
  () => Promise<RenderCoreTextMeasurementExports>;

const loadMeasurementModule: RenderCoreMeasurementModuleLoader = async () => {
  const createModule = (await import('@repo/render-core/dist/render_core.js'))
    .default as unknown as (
    arg?: Record<string, unknown>,
  ) => Promise<RenderCoreTextMeasurementExports>;
  // NOTE the absence of an `init_gl` here, and keep it absent: this instance
  // measures and must never acquire a surface. Emscripten's `main` is a no-op,
  // so the factory resolving is the whole of the initialization.
  return createModule();
};

/**
 * How long the module gets to arrive before the boot is failed.
 *
 * A BOUND is required, not merely nice. `whenReady` gates the native engine's
 * start, so a load that HANGS rather than rejects would leave the editor
 * waiting forever with no canvas and no message — and a hang is a reachable
 * shape, not a hypothetical: a fetch against a wedged custom-scheme handler
 * never settles.
 *
 * A hang produces exactly the defect this whole change removed (a text node
 * that never gets a box), arriving by a different route, and it is the worse
 * route because it is silent. Failing loudly is strictly better than that.
 *
 * Generous on purpose: this is a ~11 MB wasm module compiled and instantiated
 * on a cold start, possibly on a slow disk. The bound exists to catch a wedge,
 * not to police a slow machine.
 */
const MEASUREMENT_LOAD_TIMEOUT_MS = 30_000;

/**
 * Start loading the measurement core and return a handle usable immediately.
 *
 * Construction is synchronous and total — there is no window in which the
 * caller holds nothing — while the module itself arrives later, which is the
 * only asynchrony a webview allows for instantiating wasm of this size.
 */
export function createNativeTextMeasurementCore(
  load: RenderCoreMeasurementModuleLoader = loadMeasurementModule,
  timeoutMs: number = MEASUREMENT_LOAD_TIMEOUT_MS,
): NativeTextMeasurementCore {
  let adapted: ReturnType<typeof adaptForSharedChannels> | null = null;
  let transport: TextLayoutMetricsTransport | null = null;
  let snapshotTransport: TextLayoutSnapshotTransport | null = null;
  let pending: PendingFont[] = [];
  let disposed = false;

  let failure: { readonly error: unknown } | null = null;

  // Settles, never rejects: a failed load is RECORDED here and rethrown by
  // `whenReady()`. That is what lets the load run while nobody is holding a
  // rejectable promise.
  const loaded: Promise<void> = (async () => {
    try {
      const exports = await load();
      if (disposed) return;
      adapted = adaptForSharedChannels(exports);
      transport = createRenderCoreTextLayoutMetricsTransport(adapted.metrics);
      snapshotTransport = createRenderCoreTextLayoutSnapshotTransport(
        adapted.metrics,
      );
      const replay = pending;
      pending = [];
      for (const font of replay) {
        pushFont(
          adapted.font,
          font.familyId,
          font.faceId,
          font.bytes,
          font.opts,
        );
      }
    } catch (error) {
      failure = { error };
    }
  })();

  function rethrowFailedLoad(): void {
    if (failure) throw failure.error;
  }

  /**
   * The bound, minted once on the first `whenReady()`. `timeoutMs <= 0` opts
   * out entirely — the shape the test double wants, where "never ready" is the
   * state under test rather than a fault.
   */
  function awaitLoadWithinBound(): Promise<void> {
    if (timeoutMs <= 0) return loaded.then(rethrowFailedLoad);
    return Promise.race([
      loaded,
      new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `the text measurement core did not load within ${timeoutMs}ms. ` +
                'Native text cannot be sized without it. Check that ' +
                '`packages/render-core/dist/render_core.{js,wasm}` exists and is ' +
                'reachable from the webview — run `pnpm --filter native prepare:wasm`.',
            ),
          );
        }, timeoutMs);
        // A load that lands first cancels the timer; one that never lands is
        // cancelled by the timer firing. So nothing is left pending either way,
        // and no `unref` is needed (nor available — this runs in a webview,
        // where `setTimeout` returns a number).
        void loaded.finally(() => clearTimeout(timer));
      }),
    ]).then(rethrowFailedLoad);
  }

  let ready: Promise<void> | null = null;

  return {
    registerFont(familyId, faceId, bytes, opts) {
      if (disposed) return;
      if (!adapted) {
        pending.push({ familyId, faceId, bytes, opts });
        return;
      }
      pushFont(adapted.font, familyId, faceId, bytes, opts);
    },
    textLayoutMetrics: (document, boxWidth, boxHeight, revision) =>
      transport === null
        ? null
        : transport(document, boxWidth, boxHeight, revision),
    textLayoutSnapshot: (document, boxWidth, boxHeight, revision) =>
      snapshotTransport === null
        ? null
        : snapshotTransport(document, boxWidth, boxHeight, revision),
    whenReady() {
      ready ??= awaitLoadWithinBound();
      return ready;
    },
    teardown() {
      disposed = true;
      adapted = null;
      transport = null;
      snapshotTransport = null;
      pending = [];
    },
  };
}
