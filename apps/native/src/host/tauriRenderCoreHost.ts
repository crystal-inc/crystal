import { createNativeResourceBudget } from './render-core/NativeResourceBudget';
import { scheduleNativeFrame } from './render-core/scheduleNativeFrame';
/**
 * `TauriRenderCoreHost`: the IPC transport implementation of `RenderCoreHost`
 * (`@repo/renderer`) that drives the NATIVE Metal
 * render-core across the Tauri v2 command boundary. The `RenderCoreCanvasEngine`
 * engine holds this instead of the in-process WASM handle.
 *
 * DESIGN (mirrors the Rust `RenderHost`):
 *   - PER-FRAME methods DO NOT INVOKE. `applyDeltas`, `setViewport`, `setChrome`,
 *     `setBackground` and the three `setModifier*` plus `cleanModifiers` buffer a
 *     record, and `render()`, the frame boundary, ships the accumulated frame as
 *     ONE `frame_commit`. The wire itself lives in `nativeFrameCodec`.
 *     While an earlier commit awaits native admission, the visible camera
 *     offers its pose to the presenter on a separate latest-only queue.
 *   - The REMAINING VOID methods are FIRE-AND-FORGET: `invoke` is issued
 *     synchronously and the returned promise is NOT awaited. The FIRST rejection
 *     LATCHES the host DEAD: `onHostDead(reason)` fires ONCE and every later call
 *     is a no-op. The mount (`useCanvasEngine`) uses `onHostDead` to surface a
 *     fatal renderer state.
 *   - `applyDeltas` returns a promise settled by the FRAME's reply, not by an
 *     invoke of its own: `flushFrame` resolves every delta buffered into the frame
 *     with the frame's i32 status, and maps a rejected frame to latch-dead +
 *     `-100`. CRUCIAL bounded contract: once DEAD, `applyDeltas` returns a resolved
 *     `0` (no-op success), NOT a rejection or a negative code, so the engine's
 *     `recoverFromLateDeltaError` does NOT re-arm a BULK every frame against a
 *     permanently-failing transport; it idles while `onHostDead` surfaces the
 *     terminal renderer failure. A frame abandoned by teardown settles the same
 *     way, so a buffered delta promise never dangles.
 *   - VALUE reads (`layoutSnapshot` / `readFrameMetrics`) are
 *     SYNC-OR-CACHED: a miss returns null (or a zero snapshot for metrics) AND
 *     fires ONE background `invoke` (in-flight-deduped per key) that warms the
 *     cache for the NEXT frame. The TEXT caches are invalidated on every
 *     `applyDeltas` (coarse invalidation; consumers
 *     tolerate a null via their cached readback + per-frame re-poll). A text-cache
 *     guard drops a refresh that resolves after an intervening invalidation.
 *     `readFrameMetrics` is the EXCEPTION: metrics change per RENDER not per
 *     delta, so its last completed cache value SURVIVES invalidation and it
 *     self-refreshes on every call at the HUD's poll cadence. Its observation
 *     invoke bypasses the ordered mutation FIFO: the reply already describes an
 *     earlier completed native frame, while putting the poll in that FIFO would
 *     make profiler traffic an ordering barrier between otherwise replaceable
 *     state frames. Scene edits do not invalidate a current-host metrics reply;
 *     teardown does.
 *   - `textLayoutMetrics` is synchronous and bypasses these caches. A
 *     measurement-only WASM instance answers it while Metal paints; both receive
 *     font bytes through the single `registerFont` method below.
 *   - `samplePixel` returns the invoke promise directly (async eyedropper read).
 *   - `setCanvasActive` is EXEMPT from the dead-latch no-op: native updates
 *     RenderHost admission best-effort and independently updates the injected
 *     `CAMetalLayer` on the main thread. Layer cleanup remains valid after
 *     render-thread death: dispose `false` must still reach native or a stale
 *     Metal frame remains visible after renderer death.
 *   - `render` does not RENDER: the native side schedules its own frames. It is
 *     the frame boundary, and the one place a `frame_commit` is issued. It always
 *     reports Full (`0`): the render thread owns its own timeslicing, so there is
 *     no Partial for it to hand back.
 *   - `isContextLost` is always false (no GL context to lose on the TS side).
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * COMMAND PROTOCOL (the Rust side implements the same names and layouts)
 * ═══════════════════════════════════════════════════════════════════════════
 * Most command names mirror the in-process ABI without its leading underscore.
 * `frame_commit` and the addressed export lifecycle are native transport
 * concerns, so they use their own explicit command names.
 * Binary payloads travel as the raw invoke BODY (a `Uint8Array`:
 * Tauri v2 carries an `ArrayBuffer`/`Uint8Array` argument as a raw request body).
 * Scalar companions that must ride WITH a binary body are packed as a fixed
 * little-endian `u32` HEADER PREFIXED to the bytes: chosen over "JSON args + raw
 * body" because a header works regardless of whether the installed Tauri invoke
 * can carry BOTH a body and structured args (verified unavailable to us here, no
 * Tauri runtime, so the header is THE protocol). Non-binary calls pass a plain
 * JSON args object.
 *
 * UNITS below are exactly what the WASM path sends at each call site: the Rust
 * side must interpret them identically. Citations point at the wasm caller.
 *
 * ── PER-FRAME STATE: no command of its own ─────────────────────────────────
 * These do NOT invoke. Each buffers one little-endian RECORD into the frame
 * (see `nativeFrameCodec`), and `render()` ships the whole frame as
 * ONE `frame_commit`: a raw body, replying with the frame's delta status. The
 * units are unchanged from the per-command era; only the carrier moved.
 *
 *   method              | frame record        | record body
 *   --------------------|---------------------|----------------------------------
 *   applyDeltas         | APPLY_DELTAS        | delta bytes (variable)
 *   setChrome           | SET_CHROME          | chrome bytes (variable)
 *   setViewport         | SET_VIEWPORT        | f32 × 6: x, y, scale, w, h, dpr; optional intent, event time and activation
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
 *   setModifierBox      | SET_MODIFIER_BOX    | u32 × 2: id, flipHorizontal (0/1)
 *                       |                     |   ++ f32 × 6: x, y, w, h, rotation, skew
 *                       |                     |   x,y,w,h = LOCAL world-units box; rotation,skew =
 *                       |                     |   DEGREES. The mirror bit rides in the u32 run
 *                       |                     |   because the wire has no bool, keeping the body
 *                       |                     |   two aligned scalar runs.
 *                       |                     |   (engine passthrough; PresenceModifierBridge)
 *   setModifierCorner   | SET_MODIFIER_CORNER | u32 id ++ f32 × 4: world-units radii
 *                       |                     |   [tl,tr,br,bl] (PresenceModifierBridge)
 *   cleanModifiers      | CLEAN_MODIFIERS     | (empty)
 *
 * ── STANDALONE COMMANDS: one invoke each ───────────────────────────────────
 * Everything whose timing is NOT the frame's; resources a later frame's delta
 * references, OS-driven resize, read-backs, exports, layer lifecycle.
 *
 *   method              | command             | payload
 *   --------------------|---------------------|----------------------------------
 *   render              | frame_commit        | body: the buffered frame (above)
 *                       |                     |   → i32: the frame's delta status, or a
 *                       |                     |   FRAME_ERROR code (terminal protocol skew)
 *   resizeSurface       | resize_surface      | { width, height }: DEVICE px (clientW/H × dpr)
 *                       |                     |   → i32 resize status; 0 committed, nonzero retained old surface
 *                       |                     |   (RenderCoreCanvasEngine.applyDensity)
 *   setDebugTiles       | set_debug_tiles     | { on }: bool
 *   setProgramsPaused   | set_programs_paused | { paused }: bool
 *   setPhantomCheck     | set_phantom_check   | { on }: bool
 *   registerFont        | register_font       | body: [u32 familyId, u32 faceId,
 *                       |                     |        u32 weight, u32 style(italic?1:0),
 *                       |                     |        u32 flags] LE ++ ttf bytes
 *                       |                     |   flags: bit0 isFallback, bit1 isEmoji
 *   registerAsset       | register_asset      | body: [u32 id] LE ++ encoded bytes
 *   registerAssetRgba   | register_asset_rgba | body: [u32 id, u32 w, u32 h] LE ++ rgba
 *                       |                     |   w,h = pixels; rgba = w·h·4 unpremult bytes
 *   (several of these)  | register_resources  | body: ([u32 kind, u32 length] LE ++ one of
 *                       |                     |   the bodies above)…, in order: what waited
 *                       |                     |   in the queue side by side
 *   layoutSnapshot      | text_layout_snapshot| { id } → ArrayBuffer
 *   readFrameMetrics    | read_frame_metrics  | (none) → fixed-layout metrics buffer
 *                       |                     |   ++ the appended native present block
 *                       |                     |   (nativePresentMetrics.ts): this host's
 *                       |                     |   own render-thread frame timing
 *   samplePixel         | sample_pixels       | { x, y, w:1, h:1 } → 4 RGBA bytes
 *                       |                     |   x,y = DEVICE px, top-left origin
 *   readScreenStill     | read_screen_still   | { maxSide } → [u32 w, u32 h] LE ++ rgba, or
 *                       |                     |   empty. Outside the FIFO: answered at rest
 *   exportNode          | begin_export_node   | { id, scale, format, quality, contentsOnly }
 *                       |                     |   → request id
 *   exportNodePdf       | export_node_pdf     | { id, contentsOnly } → [status u8][reportLen u32][report][pdf]
 *   exportRegion        | begin_export_region | { viewportX, viewportY, scale, width, height,
 *                       |                     |   dpr, backgroundRgb }: an EXPLICIT camera in
 *                       |                     |   the same units as setViewport, so the bake
 *                       |                     |   ignores the on-screen viewport entirely
 *   awaitExport         | await_export        | { id } → addressed terminal outcome
 *   cancelExport        | cancel_export       | { id } → bool
 *   setCanvasRect       | set_canvas_output_rect | { rect } → this output's clip geometry
 *   setCanvasActive     | set_canvas_active   | { active, owner? } → opaque activation ticket
 *                       |                     |   LIFECYCLE only: no geometry. A hide returns
 *                       |                     |   its exact ticket, protecting replacements and
 *                       |                     |   independent outputs. See wireCanvasActive.ts
 *
 * Raster begin calls share the ordered mutation lane. Their long wait and
 * cancellation dispatch independently, so frame commits keep flowing while the
 * render thread steps the addressed job.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import type { RGBA } from '@repo/paint';
import { NativeExportTransport } from '@repo/renderer';
import {
  NativeResourceBatch,
  createResourceBatchKeys,
  type ResourceCommand,
} from './render-core/nativeResourceBatch';
import { NativeRequestOrder } from './render-core/nativeRequestOrder';
import { encodeTextFallbackFontFlag } from '@repo/renderer/render-core/channels/registerFont';
import { notifyTextLayoutSnapshotGeneration } from '@repo/renderer/render-core/readback/activeTextLayoutSource';
import {
  getInputLatencyProbeForHost,
  CANVAS_PROFILER_BUILD,
  registerInputLatencyHostPixelReadbackCapability,
  setInputLatencyHostPresentedFrameSupport,
  type InputLatencyProbe,
  type InputVisualIdentity,
} from '@repo/renderer/render-core/latency';
import {
  decodeTraceMetricId,
  decodeTraceScopeId,
  decodeTraceSiteId,
  makeTraceRef,
  TRACE_PRODUCERS,
  type CanvasTraceRecorder,
  type CausalContextStore,
  type CompactFrameContextV2,
  type CommittedFrameContext,
  type TraceRef,
  type TraceRefV2,
} from '@repo/renderer/render-core/trace';
import type { ScreenStill } from '@repo/renderer/render-core/RenderCoreHost';
import type { NativeRenderCoreHost } from '@repo/product/platform';
import { isBulkSceneDelta } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  NativeInvokeQueue,
  type NativeInvokeDiagnostics,
  type NativeInvoke,
} from './render-core/NativeInvokeQueue';
import { createNativeGeometryFontSource } from './render-core/nativeGeometryFonts';
import type { NativeTextMeasurementCore } from './render-core/textMeasurementCore';
import { nativeInvokeDiagnostics } from './render-core/nativeInvokeDiagnostics';
import { createNativePresentationReader } from './render-core/nativePresentation';
import {
  NativeReadCache,
  type NativeFrameMetricsSnapshot,
} from './render-core/NativeReadCache';
import {
  decodeNativeBytes,
  decodeFrameCommitReply,
  decodeScreenStill,
  encodeFrame,
  f32Body,
  FRAME_ERROR_STATUSES,
  FRAME_RECORD,
  idF32Body,
  mergeStateFrameCommits,
  programPointerBody,
  type DecodedFrameCommitReply,
  type NativeFrameRecord,
  u32Body,
  withHeader,
  viewportBody,
} from './render-core/nativeFrameCodec';

export type TauriInvoke = (
  command: string,
  args?: unknown,
  headers?: Record<string, string>,
) => ReturnType<NativeInvoke>;

interface SceneReplacementFrame {
  bytes: Uint8Array;
  cameraGeneration: number;
}

export interface TauriHostOptions {
  outputId?: string;
  enableCameraPresentation?: boolean;
  /** Only the agent's canonical canvas replicates its font state. */
  recordAgentFonts?: boolean;
  invoke: TauriInvoke;
  /** Fired exactly once after the first acknowledged non-negative delta apply. */
  onReady?: () => void;
  /** Called once when IPC hard-fails so the product can surface a fatal renderer state. */
  onHostDead?: (reason: string) => void;
  /** Development-only causal recorder; inert unless paired with `causalContexts`. */
  traceRecorder?: CanvasTraceRecorder;
  /** Development-only synchronous causal envelope stack. */
  causalContexts?: CausalContextStore;
  /** Development-only live IPC timing sink for the in-app profiler. */
  onNativeInvokeTiming?: NativeInvokeDiagnostics['onTiming'];
  nativeTimingToken?: () => symbol | null;
  onNativeQueueAdmission?: NativeInvokeDiagnostics['onAdmission'];
  /** Exact input lifecycle resolved by native post-present acknowledgements. */
  inputLatencyProbe?: InputLatencyProbe;
  /** Required synchronous text-measurement companion to the Metal renderer. */
  textMeasurement: NativeTextMeasurementCore;
}

function toWireRef(ref: TraceRef): TraceRefV2 {
  return {
    producerId: ref.producerId as TraceRefV2['producerId'],
    producerSeq: ref.producerSeq,
  };
}

function toWireContext(context: CommittedFrameContext): CompactFrameContextV2 {
  return {
    commitRef: toWireRef(context.commitRef),
    ...(context.causeRef === undefined
      ? {}
      : { causeRef: toWireRef(context.causeRef) }),
    ...(context.sceneRevision === undefined
      ? {}
      : { sceneRevision: context.sceneRevision }),
    ...(context.viewportRevision === undefined
      ? {}
      : { viewportRevision: context.viewportRevision }),
    ...(context.inputSeq === undefined ? {} : { inputSeq: context.inputSeq }),
    ...(context.gestureSeq === undefined
      ? {}
      : { gestureSeq: context.gestureSeq }),
    ...(context.scenarioStepSeq === undefined
      ? {}
      : { scenarioStepSeq: context.scenarioStepSeq }),
  };
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The COALESCING identity of a queued command, or `null` when the command must
 * be delivered verbatim (a "barrier").
 *
 * WHY. Every RenderHost call is serialized through one FIFO with a single frame
 * in flight, so on a pan the queue grows whenever frames are produced
 * faster than the IPC round-trip drains them, and the camera falls further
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
 * Outside `frame_commit`, `resize_surface` and `set_canvas_output_rect` qualify.
 */
function coalesceKey(cmd: string): string | null {
  return cmd === 'resize_surface' || cmd === 'set_canvas_output_rect'
    ? cmd
    : null;
}

/**
 * Frame records that can change which nodes are on screen (and so whether a
 * pointer-reading program is visible): the scene, the camera, gesture
 * modifiers. Chrome, background and the pointer itself cannot.
 */
const VISIBILITY_RECORD_TAGS = new Set<number>([
  FRAME_RECORD.APPLY_DELTAS,
  FRAME_RECORD.SET_VIEWPORT,
  FRAME_RECORD.SET_MODIFIER,
  FRAME_RECORD.SET_MODIFIER_BOX,
  FRAME_RECORD.SET_MODIFIER_CORNER,
  FRAME_RECORD.CLEAN_MODIFIERS,
  FRAME_RECORD.SET_MODIFIER_GROUP,
  FRAME_RECORD.UPDATE_MODIFIER_GROUP,
]);

export function createTauriRenderCoreHost(
  opts: TauriHostOptions,
): NativeRenderCoreHost {
  const {
    invoke,
    onReady,
    onHostDead,
    traceRecorder,
    causalContexts,
    onNativeInvokeTiming,
    nativeTimingToken,
    onNativeQueueAdmission,
    inputLatencyProbe,
    textMeasurement,
  } = opts;
  const geometryFonts = opts.recordAgentFonts
    ? createNativeGeometryFontSource(textMeasurement)
    : undefined;
  const activeTrace =
    import.meta.env.DEV &&
    traceRecorder !== undefined &&
    causalContexts !== undefined
      ? { recorder: traceRecorder, contexts: causalContexts }
      : null;
  const supportsPresentation =
    activeTrace !== null || import.meta.env.VITE_E2E === 'true';
  let host: NativeRenderCoreHost | null = null;
  let unregisterPixelReadbackCapability: (() => void) | null = null;
  inputLatencyProbe?.setPresentedFrameSupported(supportsPresentation);
  const activeLatencyProbe = (): InputLatencyProbe | null =>
    inputLatencyProbe ??
    (host === null ? null : getInputLatencyProbeForHost(host));

  let dead = false;
  let disposed = false;
  let ready = false;
  let canvasVisible = true;
  const hostClosed = Symbol('host closed');

  type CanvasActivityRequest =
    | {
        active: true;
        dispatched: boolean;
        acknowledge(owner: string | null): void;
      }
    | {
        active: false;
        dispatched: boolean;
        owner: Promise<string | null>;
      };

  let canvasOwner: Promise<string | null> | null = null;
  let visibleCameraOwner: string | null = null;
  let visibleCameraActivation = 0n;
  let cameraSequence = 0;
  // The slot's Vite frontend can reload before its native binary. Only the
  // binary can authorize stamped viewport records and paired camera receipts.
  const cameraQueue =
    opts.enableCameraPresentation &&
    Reflect.get(globalThis, '__CRYSTAL_ORDERED_CAMERA__') === true
      ? new NativeInvokeQueue(invoke, (command) => command)
      : null;
  type GesturePreview = NonNullable<
    NativeRenderCoreHost['cameraGesturePreview']
  >;
  type GestureReceipt = Parameters<GesturePreview['acknowledge']>[0];
  type StampedGestureReceipt = GestureReceipt & { intent: number };
  let acknowledgedCamera: StampedGestureReceipt | null = null;
  let cameraGeneration = 0;
  let pendingCameraSceneReset: number | null = null;
  const syncGesture = (
    receipt: StampedGestureReceipt | null,
    receiptGeneration = cameraGeneration,
  ): void => {
    if (cameraQueue === null || visibleCameraOwner === null || dead || disposed)
      return;
    // A later wheel receipt must not overwrite the end of a drag.
    const coalesce =
      receipt !== null &&
      (receipt.kind === 'wheel' || receipt.dragButton !== null);
    void cameraQueue
      .invoke(
        'sync_camera_gesture',
        {
          owner: visibleCameraOwner,
          cameraGeneration: receiptGeneration,
          receipt,
        },
        coalesce ? 'sync_camera_gesture' : null,
      )
      .catch(() => {});
  };
  const beginSceneReplacement = (): number => {
    const retiringGeneration = cameraGeneration;
    const reset = ++cameraGeneration;
    const alreadyPending = pendingCameraSceneReset !== null;
    pendingCameraSceneReset = reset;
    acknowledgedCamera = null;
    if (!alreadyPending) syncGesture(null, retiringGeneration);
    return reset;
  };
  const cameraGesturePreview: GesturePreview | undefined =
    cameraQueue === null
      ? undefined
      : {
          acknowledge(receipt) {
            if (
              pendingCameraSceneReset !== null ||
              visibleCameraOwner === null ||
              dead ||
              disposed
            )
              return;
            acknowledgedCamera = { ...receipt, intent: ++cameraSequence };
            syncGesture(acknowledgedCamera);
          },
          cancel() {
            if (acknowledgedCamera === null) return;
            acknowledgedCamera = null;
            syncGesture(null);
          },
        };
  const requestOrder =
    Reflect.get(globalThis, '__CRYSTAL_REQUEST_ORDER__') === true
      ? new NativeRequestOrder()
      : undefined;
  const send = (
    command: string,
    args: unknown,
    headers: Record<string, string> | undefined,
  ): Promise<unknown> => {
    if (headers !== undefined) return invoke(command, args, headers);
    return args === undefined ? invoke(command) : invoke(command, args);
  };
  const dispatchCanvasActivity = (
    request: CanvasActivityRequest,
    headers?: Record<string, string>,
  ): Promise<unknown> => {
    request.dispatched = true;
    if (request.active) {
      // Capture the native receipt independently of the ordered queue's promise:
      // closing that queue cannot erase an activation already sent to native.
      return send('set_canvas_active', { active: true }, headers).then(
        (owner) => {
          request.acknowledge(typeof owner === 'string' ? owner : null);
          return owner;
        },
        (error) => {
          request.acknowledge(null);
          throw error;
        },
      );
    }
    return request.owner.then((owner) =>
      owner === null
        ? undefined
        : send('set_canvas_active', { active: false, owner }, headers),
    );
  };
  const enqueueCanvasActivity = (request: CanvasActivityRequest): void => {
    const delivery = dead
      ? dispatchCanvasActivity(request, requestOrder?.end())
      : orderedInvoke('set_canvas_active', request);
    void delivery.catch(() => {
      if (request.dispatched) return;
      if (request.active) {
        request.acknowledge(null);
      } else {
        // Teardown and render-thread death close the normal queue. Layer cleanup
        // still belongs to the native main thread and must receive its ticket.
        void dispatchCanvasActivity(request, requestOrder?.end()).catch(
          () => {},
        );
      }
    });
  };
  const setCanvasActive = (active: boolean): void => {
    if (disposed) return;
    canvasVisible = active;
    if (active) {
      if (canvasOwner !== null) return;
      let acknowledge!: (owner: string | null) => void;
      const owner = new Promise<string | null>((resolve) => {
        acknowledge = resolve;
      });
      canvasOwner = owner;
      void owner.then((ticket) => {
        if (canvasOwner !== owner) return;
        visibleCameraOwner = ticket;
        // The main renderer outlives a WebView reload. Every activation starts
        // a new comparison scope even if its JavaScript camera sequence restarts.
        const activation = ticket?.slice(ticket.lastIndexOf(':') + 1);
        visibleCameraActivation =
          activation && /^\d+$/.test(activation) ? BigInt(activation) : 0n;
      });
      enqueueCanvasActivity({ active: true, dispatched: false, acknowledge });
    } else {
      const pendingOwner = canvasOwner;
      cameraGesturePreview?.cancel();
      canvasOwner = null;
      visibleCameraOwner = null;
      visibleCameraActivation = 0n;
      // A ticketless hide still forms a queue barrier, but cannot touch another
      // host's native owner. Each ticket is released once when its reply arrives.
      enqueueCanvasActivity({
        active: false,
        dispatched: false,
        owner: pendingOwner ?? Promise.resolve(null),
      });
    }
  };

  const isStateFrame = (key: string) =>
    key === 'frame_commit:state' || key === 'frame_commit:viewport';
  const invokeQueue = new NativeInvokeQueue(
    (command, args) => {
      const order = requestOrder?.headers({ command, args });
      if (command === 'set_canvas_active') {
        return dispatchCanvasActivity(args as CanvasActivityRequest, order);
      }
      if (args instanceof NativeResourceBatch) {
        const request = args.request();
        return send(request.command, request.body, order);
      }
      if (command === 'frame_commit' && !(args instanceof Uint8Array)) {
        const frame = args as SceneReplacementFrame;
        return invoke(command, frame.bytes, {
          ...order,
          'x-crystal-camera-generation': frame.cameraGeneration.toString(),
        });
      }
      return send(command, args, order);
    },
    coalesceKey,
    activeTrace !== null
      ? (event) => {
          const causeRef = makeTraceRef(
            event.surviving.producerId,
            event.surviving.producerSeq,
          );
          activeTrace.recorder.record({
            kind: 'canvas-event',
            priority: 'correctness',
            scopeId: decodeTraceScopeId(2),
            siteId: decodeTraceSiteId(4),
            action: 'drop',
            subject: 'queue',
            reason: 'queue-coalesced',
            causeRef,
            facts: [
              ...event.superseded.map((ref) => ({
                kind: 'ref' as const,
                metricId: decodeTraceMetricId(1),
                value: makeTraceRef(ref.producerId, ref.producerSeq),
              })),
              {
                kind: 'number',
                metricId: decodeTraceMetricId(2),
                value: event.supersededTotal,
              },
              {
                kind: 'number',
                metricId: decodeTraceMetricId(3),
                value: event.supersededDigest,
              },
            ],
          });
        }
      : undefined,
    CANVAS_PROFILER_BUILD &&
      (activeTrace !== null || onNativeInvokeTiming || onNativeQueueAdmission)
      ? nativeInvokeDiagnostics(
          activeTrace?.recorder ?? null,
          onNativeInvokeTiming,
          nativeTimingToken,
          onNativeQueueAdmission,
        )
      : undefined,
    (key, queuedArgs, incomingArgs) =>
      isStateFrame(key)
        ? mergeStateFrameCommits(
            queuedArgs as Uint8Array,
            incomingArgs as Uint8Array,
          )
        : queuedArgs instanceof NativeResourceBatch &&
            incomingArgs instanceof NativeResourceBatch
          ? queuedArgs.followedBy(incomingArgs)
          : incomingArgs,
    // Only geometry and pure camera pushes commute within this output. Mixed
    // chrome/modifier/reset frames and all content/I/O/lifecycle commands stay
    // barriers; no in-flight work is cancelled.
    (key) =>
      key === 'resize_surface' ||
      key === 'set_canvas_output_rect' ||
      key === 'frame_commit:viewport'
        ? 'canvas-geometry'
        : null,
    // Adjacent state frames compose even when one also carries chrome, pointer
    // or modifiers. The merged log inherits the stricter ordering of mixed state.
    (older, newer) =>
      isStateFrame(older) && isStateFrame(newer) ? 'frame_commit:state' : null,
    requestOrder,
  );
  const orderedInvoke = invokeQueue.invoke.bind(invokeQueue);

  function isHostAlive(): boolean {
    return !dead;
  }

  const readCache = new NativeReadCache(
    orderedInvoke,
    invoke,
    isHostAlive,
    () => !bufferedTextChanges,
    notifyTextLayoutSnapshotGeneration,
  );
  const exportTransport = new NativeExportTransport({
    orderedInvoke,
    prepare: async () => {
      await flushFrame();
      if (dead) throw hostClosed;
      if (sceneApplyStatus !== 0)
        throw new Error(
          `native export scene was rejected (${sceneApplyStatus})`,
        );
    },
    invoke,
    onHostDead: (reason) => latchDead(reason),
  });

  /** Latch dead + fire `onHostDead` exactly once (the fatal-IPC path). */
  function latchDead(reason: string): void {
    if (dead) return;
    dead = true;
    invokeQueue.close(hostClosed);
    cameraQueue?.close(hostClosed);
    exportTransport.dispose();
    activeLatencyProbe()?.cancelPending('unsupported');
    if (host) setInputLatencyHostPresentedFrameSupport(host, false);
    // A frame buffered but never shipped must not strand the engine's delta
    // promises. `0` matches the dead-path contract (a no-op success, never a
    // negative that would re-arm a BULK against a dead transport).
    abandonFrame(0);
    onHostDead?.(reason);
  }

  /** Issue a fire-and-forget void command; the first rejection latches dead. */
  function fireVoid(cmd: string, args?: unknown, key?: string): void {
    if (dead) return;
    void orderedInvoke(cmd, args, key).catch((err) =>
      latchDead(`${cmd}: ${errMessage(err)}`),
    );
  }

  const resourceBatchKey =
    Reflect.get(globalThis, '__CRYSTAL_RESOURCE_BATCHES__') === true
      ? createResourceBatchKeys()
      : null;
  /** Ordered like every command; those waiting side by side cross together. */
  function registerResource(command: ResourceCommand, body: Uint8Array): void {
    if (resourceBatchKey === null) fireVoid(command, body);
    else
      fireVoid(
        command,
        new NativeResourceBatch([{ command, body }]),
        resourceBatchKey(body.byteLength),
      );
  }

  // ── frame buffer ──────────────────────────────────────────────────────────
  // The engine drives a frame as a sequence of pushes ending in `render()`. We
  // accumulate them here and ship the whole frame on that `render()`, so the
  // render thread can never observe a partially-applied frame.
  let frameRecords: NativeFrameRecord[] = [];
  let bufferedCameraGeneration: number | null = null;
  // Readers must not cache a pre-commit answer under the new text epoch.
  let bufferedTextChanges = false;
  /**
   * Resolvers for `applyDeltas` promises buffered into the CURRENT frame. The
   * engine tracks each one for its delta-recovery ladder, so a buffered delta
   * must still settle. It does, from the frame reply (or with `0` if the host
   * dies or is torn down first, matching the dead-path contract).
   */
  let pendingFrameDeltas: Array<(status: number) => void> = [];

  /**
   * Whether a pointer-reading program may be on screen, known without asking
   * the render thread. The newest frame reply says it: render-core answers
   * "yes" whenever something that can change what is on screen was applied
   * since its last count, so a reply never errs toward asleep. Until the
   * replies have caught up with what this host SENT (a visibility frame still
   * in flight, or an out-of-band resize / output-rect change not yet followed
   * by a replied frame) the answer is "yes" too. Every error is toward one
   * extra frame, never toward a program that stops following the pointer.
   */
  let programPointerLiveReply = false;
  /** Sequence of the frame whose reply `programPointerLiveReply` came from. */
  let programPointerLiveReplySeq = 0;
  /** Sequence of the last sent frame that could change what is visible. */
  let lastVisibilityFrameSeq = 0;
  /** The first frame whose reply postdates the last out-of-band change. */
  let outOfBandSettledBySeq = 0;
  /** Sequence of the newest frame whose reply arrived. */
  let lastRepliedFrameSeq = 0;
  let nextFrameSeq = 0;
  /** An out-of-band command that can change what is on screen was sent. */
  function noteOutOfBandVisibilityChange(): void {
    outOfBandSettledBySeq = nextFrameSeq + 1;
  }

  function bufferFrameRecord(tag: number, body: Uint8Array): void {
    if (dead) return;
    if (
      tag === FRAME_RECORD.APPLY_DELTAS ||
      tag === FRAME_RECORD.SET_MODIFIER_BOX ||
      tag === FRAME_RECORD.CLEAN_MODIFIERS
    ) {
      bufferedTextChanges = true;
      readCache.invalidateText();
    }
    frameRecords.push({ tag, body });
  }

  /** Settle every buffered delta promise and drop the frame. */
  function abandonFrame(status: number): void {
    const resolvers = pendingFrameDeltas;
    frameRecords = [];
    bufferedCameraGeneration = null;
    bufferedTextChanges = false;
    pendingFrameDeltas = [];
    for (const resolve of resolvers) resolve(status);
  }

  function settlePresentation(
    reply: DecodedFrameCommitReply,
    receiptAtMs: number,
    visualIdentity: InputVisualIdentity,
    probe: InputLatencyProbe | null,
  ): void {
    if (reply.outcome === 'presented' && reply.presented) {
      if (
        reply.presented.inputSeq !== visualIdentity.inputSeq ||
        reply.presented.sceneRevision !== visualIdentity.sceneRevision ||
        reply.presented.viewportRevision !== visualIdentity.viewportRevision
      ) {
        if (probe?.hasPendingIdentity(visualIdentity)) {
          probe.onProtocolMismatch(visualIdentity);
        }
      } else {
        probe?.onPresentedFrame(reply.presented, receiptAtMs);
      }
    } else if (reply.outcome === 'superseded') {
      probe?.onSuperseded(visualIdentity);
    } else if (reply.outcome === 'unpainted') {
      probe?.onCommit(visualIdentity, false);
    } else {
      probe?.onUnsupported(visualIdentity);
    }
  }

  function awaitPresentation(
    ticket: number,
    visualIdentity: InputVisualIdentity,
    probe: InputLatencyProbe | null,
  ): void {
    void invoke('frame_presentation', { ticket }).then(
      (raw) => {
        const receiptAtMs = performance.now();
        if (!isHostAlive()) return;
        const reply = decodeFrameCommitReply(raw);
        if (reply === null || reply.outcome === 'pending') {
          probe?.onUnsupported(visualIdentity);
          return;
        }
        settlePresentation(reply, receiptAtMs, visualIdentity, probe);
      },
      () => probe?.onUnsupported(visualIdentity),
    );
  }

  /**
   * Ship the buffered frame as ONE `frame_commit`. A frame that pushed no state
   * (the engine's per-frame dedup makes this the steady state on a settled
   * canvas) sends nothing rather than an empty round-trip.
   */
  // Latest committed frame, including one already flushed by render(). Its
  // decoder ACK is the scene-admission boundary, independent of presentation.
  let frameApplied: Promise<number> = Promise.resolve(0);
  let sceneApplyStatus = 0;
  // The queue shares one promise across offers folded into the same native
  // commit. Its reply belongs to the newest offer, including its trace identity.
  let latestReceipt: {
    request: Promise<unknown>;
    frameSeq: number;
    visualIdentity: InputVisualIdentity | null;
    probe: InputLatencyProbe | null;
  } | null = null;
  function flushFrame(): Promise<number> {
    const probe = activeLatencyProbe();
    probe?.setPresentedFrameSupported(supportsPresentation);
    const visualIdentity =
      probe?.claimLatestPendingIdentity({ inFlight: true }) ?? null;
    if (dead || frameRecords.length === 0) {
      // Nothing to send, but any buffered delta promise must still settle.
      if (pendingFrameDeltas.length > 0) abandonFrame(0);
      if (visualIdentity) {
        probe?.onCommit(visualIdentity, false);
      }
      return frameApplied;
    }
    const frameKey = frameRecords.every(
      (record) => record.tag === FRAME_RECORD.SET_VIEWPORT,
    )
      ? 'frame_commit:viewport'
      : frameRecords.every((record) => record.tag !== FRAME_RECORD.APPLY_DELTAS)
        ? 'frame_commit:state'
        : null;
    const hasCamera =
      CANVAS_PROFILER_BUILD &&
      onNativeQueueAdmission !== undefined &&
      frameRecords.some((record) => record.tag === FRAME_RECORD.SET_VIEWPORT);
    const committed =
      activeTrace !== null
        ? visualIdentity === null
          ? activeTrace.contexts.commit(activeTrace.recorder)
          : activeTrace.contexts.commitVisual(
              activeTrace.recorder,
              visualIdentity,
            )
        : null;
    const frameSeq = ++nextFrameSeq;
    // The optimized E2E shell has no trace recorder. Only a measured input
    // needs a V2 frame, and its receipt uses the normal asynchronous ticket.
    const wireContext =
      committed !== null
        ? toWireContext(committed)
        : supportsPresentation && visualIdentity !== null
          ? {
              commitRef: {
                producerId: TRACE_PRODUCERS.ts,
                producerSeq: frameSeq,
              },
              ...visualIdentity,
            }
          : undefined;
    const encoded = encodeFrame(frameRecords, wireContext);
    if (committed !== null) {
      activeTrace?.recorder.record({
        kind: 'canvas-event',
        priority: 'correctness',
        scopeId: decodeTraceScopeId(2),
        siteId: decodeTraceSiteId(11),
        action: 'schedule',
        subject: 'queue',
        reason: 'manual',
        causeRef: committed.commitRef,
        ...(committed.sceneRevision === undefined
          ? {}
          : { sceneRevision: committed.sceneRevision }),
        ...(committed.viewportRevision === undefined
          ? {}
          : { viewportRevision: committed.viewportRevision }),
        ...(committed.inputSeq === undefined
          ? {}
          : { inputSeq: committed.inputSeq }),
        ...(committed.gestureSeq === undefined
          ? {}
          : { gestureSeq: committed.gestureSeq }),
        ...(committed.scenarioStepSeq === undefined
          ? {}
          : { scenarioStepSeq: committed.scenarioStepSeq }),
      });
    }
    const resolvers = pendingFrameDeltas;
    const frame: Uint8Array | SceneReplacementFrame =
      bufferedCameraGeneration === null
        ? encoded.bytes
        : { bytes: encoded.bytes, cameraGeneration: bufferedCameraGeneration };
    if (frameRecords.some((record) => VISIBILITY_RECORD_TAGS.has(record.tag))) {
      lastVisibilityFrameSeq = frameSeq;
    }
    frameRecords = [];
    bufferedCameraGeneration = null;
    bufferedTextChanges = false;
    pendingFrameDeltas = [];
    const request = orderedInvoke(
      'frame_commit',
      frame,
      frameKey,
      encoded.commitRef ?? undefined,
      hasCamera,
    );
    if (latestReceipt?.request === request) {
      if (latestReceipt.visualIdentity)
        latestReceipt.probe?.onSuperseded(latestReceipt.visualIdentity);
      latestReceipt.frameSeq = frameSeq;
      latestReceipt.visualIdentity = visualIdentity;
      latestReceipt.probe = probe;
      return frameApplied;
    }
    const receipt = { request, frameSeq, visualIdentity, probe };
    latestReceipt = receipt;
    frameApplied = request.then(
      (r) => {
        const { frameSeq, visualIdentity, probe } = receipt;
        if (latestReceipt === receipt) latestReceipt = null;
        const receiptAtMs = performance.now();
        if (!isHostAlive()) {
          for (const resolve of resolvers) resolve(0);
          return -100;
        }
        // Frame-decoder failures are terminal protocol skew/corruption, not delta
        // rejections. Resolving them as a delta status would make the engine
        // retry BULK forever against a decoder that cannot read the envelope.
        const reply = decodeFrameCommitReply(r);
        if (reply === null) {
          latchDead(`frame_commit: invalid frame reply ${String(r)}`);
          for (const resolve of resolvers) resolve(0);
          return -100;
        }
        const { status } = reply;
        if (FRAME_ERROR_STATUSES.has(status)) {
          latchDead(`frame_commit: frame protocol status ${status}`);
          for (const resolve of resolvers) resolve(0);
          return -100;
        }
        // The newest frame's answer stands, whichever reply lands last.
        if (frameSeq > programPointerLiveReplySeq) {
          programPointerLiveReply = reply.programPointerLive;
          programPointerLiveReplySeq = frameSeq;
        }
        lastRepliedFrameSeq = Math.max(lastRepliedFrameSeq, frameSeq);
        if (visualIdentity !== null) {
          if (reply.outcome === 'pending' && reply.ticket !== undefined) {
            // The frame is applied; its presentation arrives on its own call so
            // the next frame's commit never waits for this one to be shown.
            awaitPresentation(reply.ticket, visualIdentity, probe);
          } else {
            settlePresentation(reply, receiptAtMs, visualIdentity, probe);
          }
        }
        // Otherwise the reply is the frame's delta status: the FIRST rejecting
        // code, else 0 (the Rust decoder's contract). Every delta buffered into
        // this frame settles on it.
        if (status >= 0 && !ready) {
          ready = true;
          onReady?.();
        }
        if (resolvers.length > 0) sceneApplyStatus = status;
        for (const resolve of resolvers) resolve(status);
        return status;
      },
      (err) => {
        if (latestReceipt === receipt) latestReceipt = null;
        if (err === hostClosed) {
          for (const resolve of resolvers) resolve(0);
          return -100;
        }
        latchDead(`frame_commit: ${errMessage(err)}`);
        for (const resolve of resolvers) resolve(-100);
        return -100;
      },
    );
    return frameApplied;
  }

  const resourceBudget = createNativeResourceBudget(
    orderedInvoke,
    isHostAlive,
    flushFrame,
    () => readCache.invalidateText(),
    () => canvasVisible,
  );
  host = {
    resourceBudget: resourceBudget.port,
    scheduleFrame: (callback) =>
      scheduleNativeFrame(callback, () => canvasVisible),
    outputId: opts.outputId,
    cameraGesturePreview,
    beginSceneReplacement:
      cameraQueue === null ? undefined : beginSceneReplacement,
    // The decoder ACK: the render thread owns the frame and paints it on its own.
    awaitSubmittedFrame: () => frameApplied,
    // Only the render thread's presented-drawable callback can complete a
    // capture; a decoder ACK is never a visible-frame receipt.
    awaitPresentedScene: createNativePresentationReader(
      orderedInvoke,
      isHostAlive,
    ),

    // ── what this host's frame metrics mean ─────────────────────────────────
    // `render` here posts a frame and returns (see the header): the render
    // thread paints on its own schedule. So `readFrameMetrics` answers from a
    // background-warmed cache of some EARLIER completed frame: real Rust
    // numbers, on a different timeline from the tick that read them, and a zero
    // snapshot until the first reply lands. Attributing either to this tick's
    // budget is what made the renderer look free on the platform where the
    // shell never times it. The gap between samples is likewise the cadence at
    // which the shell COMMITS a frame, not the rate the canvas presents at.
    //
    // The rate the canvas DOES present at is measured by the render thread
    // itself and rides on `readFrameMetrics().nativePresent`; see
    // `nativePresentMetrics.ts`. `presentToPresentMs` there is the analogue of
    // the web host's `dt` and the honest denominator for a frame budget here.
    // These two flags describe the SHARED block only, and are unchanged by it.
    frameMetrics: {
      rendererCostMeasured: false,
      frameIntervalMeaning: 'commit-cadence',
    },
    textLayoutSnapshotAvailability: 'async-cache',

    // ── delta channel ───────────────────────────────────────────────────────
    applyDeltas(buf: ArrayBuffer): number | Promise<number> {
      // Dead → resolved 0 (no-op success). Bounded-recovery contract: never
      // return a negative/rejected code once dead, or the engine re-arms BULK
      // every frame. The scene stops updating; onHostDead surfaces the failure.
      if (dead) return 0;
      const reset =
        cameraQueue !== null && isBulkSceneDelta(buf)
          ? beginSceneReplacement()
          : null;
      if (reset !== null) bufferedCameraGeneration = reset;
      // Buffered into the frame, NOT sent now: the status arrives with the
      // frame reply (see `flushFrame`).
      bufferFrameRecord(FRAME_RECORD.APPLY_DELTAS, new Uint8Array(buf));
      return new Promise<number>((resolve) => {
        pendingFrameDeltas.push((status) => {
          if (
            reset !== null &&
            pendingCameraSceneReset === reset &&
            status === 0
          )
            pendingCameraSceneReset = null;
          resolve(status);
        });
      });
    },

    // ── per-frame state channel (buffered into the frame) ────────────────────
    setViewport(x, y, scale, w, h, dpr): void {
      const camera = [x, y, scale, w, h, dpr];
      const confirmed = acknowledgedCamera;
      if (
        confirmed !== null &&
        camera.some((value, index) => confirmed.camera[index] !== value)
      ) {
        cameraGesturePreview?.cancel();
      }
      const receipt = acknowledgedCamera;
      const intent =
        cameraQueue === null ? 0 : (receipt?.intent ?? ++cameraSequence);
      // Only a live drag has a matching raw AppKit point. Wheel, pointerup
      // and programmatic poses settle in editor order without waiting for one.
      const eventTimeMs =
        receipt?.kind === 'drag' && receipt.dragButton !== null
          ? receipt.timeMs
          : undefined;
      bufferFrameRecord(
        FRAME_RECORD.SET_VIEWPORT,
        viewportBody(camera, visibleCameraActivation, intent, eventTimeMs),
      );
      if (
        cameraQueue !== null &&
        visibleCameraOwner !== null &&
        pendingCameraSceneReset === null &&
        acknowledgedCamera === null &&
        latestReceipt !== null &&
        !dead &&
        !disposed
      ) {
        // A dropped preview sample has no bearing on the ordered commit.
        void cameraQueue
          .invoke('offer_camera_presentation', {
            owner: visibleCameraOwner,
            sequence: intent,
            cameraGeneration,
            camera,
          })
          .catch(() => {});
      }
    },
    setChrome(bytes): void {
      bufferFrameRecord(FRAME_RECORD.SET_CHROME, bytes);
    },
    setBackground(bgColor, dotColor, pattern): void {
      bufferFrameRecord(
        FRAME_RECORD.SET_BACKGROUND,
        u32Body([bgColor, dotColor, pattern]),
      );
    },
    setModifier(id, tx, ty): void {
      bufferFrameRecord(FRAME_RECORD.SET_MODIFIER, idF32Body(id, [tx, ty]));
    },
    setModifierGroup(ids, tx, ty): void {
      const body = new Uint8Array(12 + ids.byteLength);
      const view = new DataView(body.buffer);
      view.setUint32(0, ids.length, true);
      view.setFloat32(4, tx, true);
      view.setFloat32(8, ty, true);
      ids.forEach((id, index) => view.setUint32(12 + index * 4, id, true));
      bufferFrameRecord(FRAME_RECORD.SET_MODIFIER_GROUP, body);
    },
    updateModifierGroup(tx, ty): void {
      bufferFrameRecord(FRAME_RECORD.UPDATE_MODIFIER_GROUP, f32Body([tx, ty]));
    },
    setModifierBox(id, x, y, w, h, rotation, skew, flipHorizontal): void {
      bufferFrameRecord(
        FRAME_RECORD.SET_MODIFIER_BOX,
        withHeader(
          [id, flipHorizontal ? 1 : 0],
          f32Body([x, y, w, h, rotation, skew]),
        ),
      );
    },
    setModifierCorner(id, r0, r1, r2, r3): void {
      bufferFrameRecord(
        FRAME_RECORD.SET_MODIFIER_CORNER,
        idF32Body(id, [r0, r1, r2, r3]),
      );
    },
    cleanModifiers(): void {
      bufferFrameRecord(FRAME_RECORD.CLEAN_MODIFIERS, new Uint8Array(0));
    },
    setProgramPointer(worldX, worldY, flags): void {
      bufferFrameRecord(
        FRAME_RECORD.SET_PROGRAM_POINTER,
        programPointerBody(worldX, worldY, flags),
      );
    },
    // Answered from the last frame reply, never by asking the render thread.
    programPointerLive(): boolean {
      if (dead) return false;
      return (
        programPointerLiveReply ||
        lastVisibilityFrameSeq > lastRepliedFrameSeq ||
        outOfBandSettledBySeq > lastRepliedFrameSeq
      );
    },

    // ── out-of-band commands (NOT part of a frame) ───────────────────────────
    // The surface size is OS-driven since the full-window layer landed: it must
    // repaint DURING a window drag rather than wait for a TS frame.
    resizeSurface(width, height): Promise<number> {
      if (dead) return Promise.resolve(-100);
      noteOutOfBandVisibilityChange();
      return orderedInvoke('resize_surface', { width, height }).then(
        (status) => Number(status),
        (error) => {
          latchDead(`resize_surface: ${errMessage(error)}`);
          return -100;
        },
      );
    },
    setDebugTiles(on): void {
      fireVoid('set_debug_tiles', { on });
    },
    setProgramsPaused(paused): void {
      fireVoid('set_programs_paused', { paused });
    },
    setPhantomCheck(on): void {
      fireVoid('set_phantom_check', { on });
    },
    /** Feed the measuring and painting render-core instances from one font push. */
    registerFont(familyId, faceId, bytes, fontOpts): void {
      readCache.invalidateText();
      if (geometryFonts)
        geometryFonts.install(familyId, faceId, bytes, fontOpts);
      else textMeasurement.registerFont(familyId, faceId, bytes, fontOpts);
      const flags =
        encodeTextFallbackFontFlag(fontOpts) | (fontOpts.isEmoji ? 0b10 : 0);
      registerResource(
        'register_font',
        withHeader(
          [familyId, faceId, fontOpts.weight, fontOpts.italic ? 1 : 0, flags],
          bytes,
        ),
      );
    },
    // A program definition's registration payload carries its own wire id.
    // Ordered with the frame commits, so it lands before the delta naming it.
    // A definition change can bring a pointer program on screen (or take
    // one off) without any frame: unknown until a later frame replies.
    registerProgram(bytes): void {
      noteOutOfBandVisibilityChange();
      fireVoid('register_program', bytes);
    },
    unregisterProgram(wireId): void {
      noteOutOfBandVisibilityChange();
      fireVoid('unregister_program', { id: wireId });
    },
    supportsFrameGrowth:
      Reflect.get(globalThis, '__CRYSTAL_FRAME_GROWTH__') === true,
    supportsAnimationFollow:
      Reflect.get(globalThis, '__CRYSTAL_ANIMATION_FOLLOW__') === true,
    supportsAnimationInstanceTransitions:
      Reflect.get(globalThis, '__CRYSTAL_ANIMATION_INSTANCE_TRANSITIONS__') ===
      true,
    registerAnimationClip(clipId, bytes): void {
      registerResource('register_animation_clip', withHeader([clipId], bytes));
    },
    registerAsset(assetId, bytes): void {
      registerResource('register_asset', withHeader([assetId], bytes));
    },
    registerAssetRgba(assetId, rgba, width, height): void {
      registerResource(
        'register_asset_rgba',
        withHeader([assetId, width, height], rgba),
      );
    },

    // ── frame boundary ───────────────────────────────────────────────────────
    /**
     * The engine's end-of-frame call. On the WASM host this is where the core
     * actually paints; here it is the FRAME BOUNDARY: the buffered per-frame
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
    layoutSnapshot(nodeId): Uint8Array | null {
      return readCache.layoutSnapshot(nodeId);
    },
    /** Current-payload sizing, answered synchronously without the read cache. */
    bindTextLayoutMetricsProvider: geometryFonts?.bind,
    textLayoutMetrics: textMeasurement.textLayoutMetrics,
    textLayoutSnapshot: textMeasurement.textLayoutSnapshot,
    textOutlines: textMeasurement.textOutlines,
    /**
     * Resolves once this host can measure text. The mount awaits it before
     * starting the engine, so no frame is projected without the text authority.
     */
    whenReady: textMeasurement.whenReady,
    /**
     * The shared render-core snapshot WITH this host's own frame timing attached
     * as `nativePresent` (see {@link NativeFrameMetricsSnapshot}). The extra key
     * rides on the value rather than on the `RenderCoreHost` contract because the
     * in-process host has nothing to put there: its `render()` paints, so the
     * shell's own clock already measures the canvas's frame.
     */
    readFrameMetrics(): NativeFrameMetricsSnapshot {
      return readCache.readFrameMetrics();
    },
    sampleRegion(x, y, width, height): Promise<Uint8Array | null> | null {
      if (dead || width <= 0 || height <= 0) return null;
      return orderedInvoke('sample_pixels', {
        x: Math.floor(x),
        y: Math.floor(y),
        w: Math.floor(width),
        h: Math.floor(height),
      }).then(
        (result) => {
          if (!isHostAlive()) return null;
          const bytes = decodeNativeBytes(result);
          return bytes?.length === Math.floor(width) * Math.floor(height) * 4
            ? bytes
            : null;
        },
        () => null,
      );
    },
    async readScreenStill(maxSide): Promise<ScreenStill | null> {
      if (dead) return null;
      try {
        // Beside the FIFO, like the metrics poll: the render thread answers once
        // it is at rest, and no frame may wait behind that.
        const reply = await invoke('read_screen_still', { maxSide });
        return isHostAlive() ? decodeScreenStill(reply) : null;
      } catch {
        return null;
      }
    },
    samplePixel(x, y): Promise<RGBA | null> | null {
      // Eyedropper read: async, returned directly. A failure is non-fatal (it
      // does NOT latch dead: a bad pixel read shouldn't kill the whole host).
      if (dead) return null;
      return orderedInvoke('sample_pixels', {
        x: Math.round(x),
        y: Math.round(y),
        w: 1,
        h: 1,
      }).then(
        (r) => {
          if (!isHostAlive()) return null;
          const bytes = decodeNativeBytes(r);
          if (!bytes || bytes.length < 4) return null;
          return {
            r: bytes[0]! / 255,
            g: bytes[1]! / 255,
            b: bytes[2]! / 255,
            a: bytes[3]! / 255,
          };
        },
        () => null,
      );
    },

    exportTransport,

    // ── native layer lifecycle ───────────────────────────────────────────────
    setCanvasRect(rect): void {
      cameraGesturePreview?.cancel();
      noteOutOfBandVisibilityChange();
      fireVoid('set_canvas_output_rect', { rect });
    },

    setCanvasActive,

    // ── teardown ─────────────────────────────────────────────────────────────
    teardown(): void {
      // Latch dead WITHOUT firing onHostDead. This is a deliberate shutdown,
      // not a fault, so it must not trigger the mount chain's fatal handler.
      if (disposed) return;
      setCanvasActive(false);
      disposed = true;
      dead = true;
      invokeQueue.close(hostClosed);
      cameraQueue?.close(hostClosed);
      exportTransport.dispose();
      activeLatencyProbe()?.cancelPending('unsupported');
      setInputLatencyHostPresentedFrameSupport(host!, false);
      unregisterPixelReadbackCapability?.();
      unregisterPixelReadbackCapability = null;
      abandonFrame(0);
      resourceBudget.dispose();
      readCache.dispose();
      geometryFonts?.dispose();
      textMeasurement.teardown();
    },
  };
  unregisterPixelReadbackCapability =
    registerInputLatencyHostPixelReadbackCapability(host, 'async');
  setInputLatencyHostPresentedFrameSupport(host, supportsPresentation);
  return host;
}
