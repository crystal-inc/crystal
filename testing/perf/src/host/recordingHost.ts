import type { RGBA } from '@repo/paint';
import type { RenderCoreHost } from '@repo/renderer/render-core/RenderCoreHost';
import { HEADER_FLAGS, HEADER_SIZE } from '@repo/renderer/render-core/generated/deltaLayoutV2';

/**
 * Byte offset of the delta header's `flags` u16 — the last 2 bytes of the 12 B
 * header (`magic` u8x4 + `version` u16 + `count` u32 + `flags` u16), per
 * `schema/delta-v2.json` and `encodeDeltaBuffer.ts#writeHeaderV2`. There is no
 * generated offset constant for the top-level delta header (only the bit
 * mask, `HEADER_FLAGS.BULK`), so the offset is pinned here against the same
 * schema the writer and every other reader are pinned against.
 */
const DELTA_HEADER_FLAGS_OFFSET = 10;

/**
 * Byte offset of the delta header's `count` u32 — the total UPSERT + REMOVE +
 * REORDER record count `encodeDeltaBuffer.ts#writeHeaderV2` writes at
 * `view.setUint32(6, records.length, true)`. `DeltaSerializerV2` computes this
 * count internally and only ever surfaces it inside a `devTrace(...)` closure
 * (never a return value), so it is not readable from the serializer itself —
 * it is readable from the SAME bytes this host already receives, at this
 * fixed offset, pinned against the same schema `DELTA_HEADER_FLAGS_OFFSET` is.
 */
const DELTA_HEADER_COUNT_OFFSET = 6;

/**
 * Work counted at the `RenderCoreHost` seam — the boundary between the TS
 * engine and the GPU rasterizer this harness replaces. Every field is work
 * the engine DECIDED to do; none of it is inferred from anything else.
 */
export interface HostCounts {
  /** `applyDeltas` invocations. */
  applyCalls: number;
  /** Of those, the ones carrying the BULK header flag (a full re-seed). */
  bulkCalls: number;
  /** Summed `byteLength` across every `applyDeltas` buffer. */
  deltaBytes: number;
  /**
   * Summed record `count` (UPSERT + REMOVE + REORDER, per the header's u32)
   * across every `applyDeltas` buffer — how many elements/reorders the
   * renderer was told about, distinct from how many BYTES that cost.
   */
  deltaRecords: number;
  /** Summed `byteLength` across every `setChrome` push. */
  chromeBytes: number;
  /** `render` invocations. */
  renderCalls: number;
  /**
   * `setViewport` invocations. Counted for host-seam completeness — every
   * call the engine makes across this boundary has a field here — but NOT
   * one of the closed `PERF_METRICS` `collect.ts` reports: no committed
   * script's phase has needed "how many times did the viewport get pushed"
   * distinct from `framesSignalled` (the frame-loop wake count `camera` and
   * every other step kind already drives), and this harness does not invent
   * a metric a script does not yet need. It stays on `HostCounts` rather
   * than being dropped so a future viewport-focused script/metric has a
   * value to read without adding a new counting site at this seam.
   */
  viewportPushes: number;
}

/** The single source of truth for `HostCounts`' shape, at zero. */
function zeroCounts(): HostCounts {
  return {
    applyCalls: 0,
    bulkCalls: 0,
    deltaBytes: 0,
    deltaRecords: 0,
    chromeBytes: 0,
    renderCalls: 0,
    viewportPushes: 0,
  };
}

/**
 * A `RenderCoreHost` that performs no rasterization and instead counts what
 * crossed the seam. This is the measuring instrument the perf harness reads,
 * not a stub built only to let the engine boot — an implementation that
 * returned zeros for everything would silently measure half the system.
 *
 * Required (non-optional) `RenderCoreHost` members are all implemented, so
 * the engine's normal frame loop (scene delta → viewport → chrome → render →
 * gesture-modifier cleanup → font/asset registration → readback) runs
 * end-to-end without a missing-member crash. Members left off are the
 * OPTIONAL ones the engine already degrades gracefully without, and which
 * this harness's scene-and-frame-counting job never reaches:
 *
 * - `resizeSurface`, `setDebugTiles`, `setPhantomCheck`, `gpuTiming` — dev
 *   tooling and surface-resize concerns; unused headless.
 * - `awaitPresentedScene`, `frameMetrics`, `textLayoutSnapshotAvailability`,
 *   `readFrameMetrics`, `textLayoutSnapshot`, `registerAssetRgba`,
 *   `rasterExport`, `exportTransport` — every call site in
 *   `RenderCoreCanvasEngine` guards these behind `core?.member` /
 *   `if (core.member)` before use, so an absent member is read as "this host
 *   doesn't offer that", never called.
 * - `textLayoutMetrics` — deliberately absent (not merely unimplemented).
 *   With no metrics transport installed, the engine's text-intrinsic
 *   geometry stage returns an empty plan before touching a node, which is
 *   the exact semantics later fixed-size-text-only measurement tasks need.
 *   Adding it here would fake a capability nothing in this harness backs.
 */
export function createRecordingHost(): {
  host: RenderCoreHost;
  counts: HostCounts;
  reset: () => void;
} {
  const counts = zeroCounts();

  const host: RenderCoreHost = {
    applyDeltas(buf: ArrayBuffer): number {
      counts.applyCalls += 1;
      counts.deltaBytes += buf.byteLength;
      if (buf.byteLength >= HEADER_SIZE) {
        const view = new DataView(buf);
        counts.deltaRecords += view.getUint32(DELTA_HEADER_COUNT_OFFSET, true);
        const flags = view.getUint16(DELTA_HEADER_FLAGS_OFFSET, true);
        if ((flags & HEADER_FLAGS.BULK) !== 0) counts.bulkCalls += 1;
      }
      return 0;
    },
    setViewport(
      _x: number,
      _y: number,
      _scale: number,
      _w: number,
      _h: number,
      _dpr: number,
    ): void {
      counts.viewportPushes += 1;
    },
    render(_nowMs: number, _budgetMs: number): number {
      counts.renderCalls += 1;
      return 0;
    },
    setChrome(bytes: Uint8Array): void {
      counts.chromeBytes += bytes.byteLength;
    },
    setBackground(_bgColor: number, _dotColor: number, _pattern: number): void {},
    setModifier(_internedId: number, _tx: number, _ty: number): void {},
    setModifierBox(
      _internedId: number,
      _x: number,
      _y: number,
      _w: number,
      _h: number,
      _rotation: number,
      _skew: number,
      _flipHorizontal: boolean,
    ): void {},
    setModifierCorner(
      _internedId: number,
      _r0: number,
      _r1: number,
      _r2: number,
      _r3: number,
    ): void {},
    cleanModifiers(): void {},
    registerFont(): void {},
    registerAsset(): void {},
    layoutSnapshot(_nodeId: number): Uint8Array | null {
      // Honest cache-miss: no render-core pre-pass ever runs against this
      // host, so a synchronous snapshot is never available. Callers already
      // fall back to in-thread layout on a miss.
      return null;
    },
    samplePixel(_x: number, _y: number): RGBA | null {
      // No painted surface exists behind this host.
      return null;
    },
    isContextLost(): boolean {
      return false;
    },
    teardown(): void {},
  };

  return {
    host,
    counts,
    reset(): void {
      // Reassigns every field FROM `zeroCounts()` — the same function that
      // defines the shape at construction — so `reset` cannot drift from
      // `HostCounts` as fields are added. Mutates the existing `counts`
      // object in place (never replaces the reference) because the caller
      // destructured it once and keeps reading through that binding.
      Object.assign(counts, zeroCounts());
    },
  };
}
