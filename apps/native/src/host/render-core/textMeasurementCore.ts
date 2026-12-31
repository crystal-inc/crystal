/**
 * Synchronous text measurement for the native host. Metal paints on its render
 * thread, while this surfaceless in-webview WASM instance measures with the
 * same render-core implementation and font bytes. Font registration is fanned
 * out by `TauriRenderCoreHost.registerFont` so both instances stay equivalent.
 */
import { measureDevWork } from '@repo/shared';
import renderCoreWasmUrl from '@repo/render-core/dist/render_core.wasm?url';
import { registerFont as pushFont } from '@repo/renderer/render-core/channels/registerFont';
import {
  createRenderCoreTextLayoutMetricsTransport,
  createRenderCoreTextLayoutSnapshotTransport,
  createRenderCoreTextOutlinesTransport,
  type TextLayoutMetricsTransport,
  type TextLayoutSnapshotTransport,
  type TextOutlinesTransport,
} from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import { trackTextCore } from '../pageMemory';

/** Surfaceless measurement exports, pinned to Rust by the WASM ABI test. */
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
  /** Byte length of the last measurement. Read it after the measurement call. */
  _measure_text_layout_metrics_len(): number;
  _measure_text_layout_snapshot(
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ): number;
  _measure_text_layout_snapshot_len(): number;
  _measure_text_layout_outlines(
    ptr: number,
    len: number,
    boxW: number,
    boxH: number,
    revision: number,
  ): number;
  _measure_text_layout_outlines_len(): number;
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
   * is what makes the replay faithful: a re-registration REPLACES a face, so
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
  /** Returns `null` before load and after teardown, never an estimated record. */
  readonly textLayoutMetrics: TextLayoutMetricsTransport;
  /** Canonical occurrence positions from this same surfaceless font store. */
  readonly textLayoutSnapshot: TextLayoutSnapshotTransport;
  /** An export's vector text, from this same surfaceless font store. */
  readonly textOutlines: TextOutlinesTransport;
  /**
   * Resolves after load and buffered-font replay. The rejecting, timeout-bounded
   * promise is created lazily to avoid unhandled rejections in unused hosts.
   */
  whenReady(): Promise<void>;
  /** Drop the module handle. Later calls are inert. Idempotent. */
  teardown(): void;
}

/**
 * Adapt the measurement exports to the shared font and metrics channels.
 * `HEAPU8` remains a getter because Emscripten replaces it on memory growth.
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
      // Object spread snapshots accessors. WASM may replace its heap during _malloc,
      // so each push must read the current view after allocating.
      get HEAPU8(): Uint8Array {
        return exports.HEAPU8;
      },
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
      // measurement store has no unregister and never needs one: a face is
      // replaced by re-registering it.
      _unregister_font: () => {},
    },
    metrics: {
      ...heap,
      get HEAPU8(): Uint8Array {
        return exports.HEAPU8;
      },
      _text_layout_metrics: (ptr, len, boxW, boxH, revision) =>
        exports._measure_text_layout_metrics(ptr, len, boxW, boxH, revision),
      _text_layout_metrics_len: () =>
        exports._measure_text_layout_metrics_len(),
      _text_layout_payload_snapshot: (ptr, len, boxW, boxH, revision) =>
        exports._measure_text_layout_snapshot(ptr, len, boxW, boxH, revision),
      _text_layout_payload_snapshot_len: () =>
        exports._measure_text_layout_snapshot_len(),
      _text_layout_payload_outlines: (ptr, len, boxW, boxH, revision) =>
        exports._measure_text_layout_outlines(ptr, len, boxW, boxH, revision),
      _text_layout_payload_outlines_len: () =>
        exports._measure_text_layout_outlines_len(),
    },
  };
}

/** Injectable so lifecycle tests do not need the built WASM artifact. */
type RenderCoreMeasurementModuleLoader =
  () => Promise<RenderCoreTextMeasurementExports>;

/** Fail a wedged measurement boot without penalizing an ordinary cold load. */
const MEASUREMENT_LOAD_TIMEOUT_MS = 30_000;

async function compileMeasurementModule(
  signal: AbortSignal,
): Promise<WebAssembly.Module> {
  // Native WKWebView exceeded the look deadline with implicit streaming and
  // with byte-only instantiation. Consume the body while compiling its stream,
  // as the native loader requires, before constructing the isolated instance.
  const response = await fetch(renderCoreWasmUrl, {
    credentials: 'same-origin',
    signal,
  });
  if (!response.ok) {
    throw new Error(
      `Could not load the text measurement core: HTTP ${response.status}.`,
    );
  }
  const bytes = response.clone().arrayBuffer();
  const compiled = WebAssembly.compileStreaming(response).catch(async () =>
    WebAssembly.compile(await bytes),
  );
  const [wasmModule] = await Promise.all([compiled, bytes]);
  return wasmModule;
}

let compiledMeasurementModule: Promise<WebAssembly.Module> | undefined;

async function loadSharedMeasurementModule(): Promise<WebAssembly.Module> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Timed out compiling the text measurement module.'));
    }, MEASUREMENT_LOAD_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      compileMeasurementModule(controller.signal),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function getCompiledMeasurementModule(): Promise<WebAssembly.Module> {
  // Share immutable code across outputs. Each canvas still has its own heap
  // and fonts, and closing one does not affect another canvas.
  compiledMeasurementModule ??= loadSharedMeasurementModule().catch((error) => {
    compiledMeasurementModule = undefined;
    throw error;
  });
  return compiledMeasurementModule;
}

/** Each realm instantiates its own surfaceless heap from the same immutable module. */
export async function instantiateMeasurementModule(
  compiled: WebAssembly.Module | Promise<WebAssembly.Module>,
) {
  const [{ default: factory }, wasmModule] = await Promise.all([
    import('@repo/render-core/dist/render_core.js'),
    compiled,
  ]);
  const createModule = factory as unknown as (
    arg?: Record<string, unknown>,
  ) => Promise<RenderCoreTextMeasurementExports>;
  // WebView2 rejects synchronous construction of large WASM instances on
  // the UI thread, even from a compiled module. Emscripten only accepts a
  // success callback, so propagate asynchronous failures to our caller too.
  return new Promise<RenderCoreTextMeasurementExports>((resolve, reject) => {
    const module = createModule({
      instantiateWasm(
        imports: WebAssembly.Imports,
        receiveInstance: (
          instance: WebAssembly.Instance,
          module: WebAssembly.Module,
        ) => void,
      ) {
        void WebAssembly.instantiate(wasmModule, imports)
          .then((instance) => receiveInstance(instance, wasmModule))
          .catch(reject);
        return {};
      },
    });
    module.then((exports) => {
      trackTextCore(exports);
      resolve(exports);
    }, reject);
  });
}

const loadMeasurementModule: RenderCoreMeasurementModuleLoader = () =>
  instantiateMeasurementModule(getCompiledMeasurementModule());

/** Start loading the measurement core and return an immediately usable handle. */
export function createNativeTextMeasurementCore(
  load: RenderCoreMeasurementModuleLoader = loadMeasurementModule,
  timeoutMs: number = MEASUREMENT_LOAD_TIMEOUT_MS,
  now: () => number = () => performance.now(),
): NativeTextMeasurementCore {
  let adapted: ReturnType<typeof adaptForSharedChannels> | null = null;
  let transport: TextLayoutMetricsTransport | null = null;
  let snapshotTransport: TextLayoutSnapshotTransport | null = null;
  let outlinesTransport: TextOutlinesTransport | null = null;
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
      outlinesTransport = createRenderCoreTextOutlinesTransport(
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
   * `timeoutMs <= 0` disables the bound for never-ready test doubles.
   *
   * The bound is for a load that is STUCK, so it counts only time the event loop was free to
   * finish it. Opening a large document holds the main thread for seconds while this loads; a
   * wall-clock timer then fires the moment the thread frees, failing a load that was about to
   * land. Each tick is credited at most two intervals, so a tick that arrives late (the thread
   * was busy elsewhere) adds what a free loop would have, and the rest is reported, not charged.
   */
  function awaitLoadWithinBound(): Promise<void> {
    if (timeoutMs <= 0) return loaded.then(rethrowFailedLoad);
    const interval = Math.min(250, timeoutMs);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      let credited = 0;
      let busy = 0;
      let last = now();
      const tick = () => {
        const at = now();
        const elapsed = Math.max(0, at - last);
        last = at;
        const counted = Math.min(elapsed, interval * 2);
        credited += counted;
        busy += elapsed - counted;
        if (credited < timeoutMs) {
          timer = setTimeout(tick, interval);
          return;
        }
        reject(
          new Error(
            `the text measurement core did not load within ${timeoutMs}ms` +
              (busy >= 1_000
                ? ` (the page was also busy elsewhere for ${Math.round(busy / 1_000)}s)`
                : '') +
              '. Native text cannot be sized without it. Check that ' +
              '`packages/render-core/dist/render_core.{js,wasm}` exists and is ' +
              'reachable from the webview: run `pnpm --filter native prepare:wasm`.',
          ),
        );
      };
      timer = setTimeout(tick, interval);
    });
    // A load that lands first stops the ticking; nothing is left pending either way.
    void loaded.finally(() => clearTimeout(timer));
    return Promise.race([loaded, expired]).then(rethrowFailedLoad);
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
      measureDevWork(
        'native.text-metrics.measure',
        () => transport?.(document, boxWidth, boxHeight, revision) ?? null,
      ),
    textLayoutSnapshot: (document, boxWidth, boxHeight, revision) =>
      snapshotTransport === null
        ? null
        : snapshotTransport(document, boxWidth, boxHeight, revision),
    textOutlines: (document, boxWidth, boxHeight, revision) =>
      outlinesTransport === null
        ? null
        : outlinesTransport(document, boxWidth, boxHeight, revision),
    whenReady() {
      ready ??= awaitLoadWithinBound();
      return ready;
    },
    teardown() {
      disposed = true;
      adapted = null;
      transport = null;
      snapshotTransport = null;
      outlinesTransport = null;
      pending = [];
    },
  };
}
