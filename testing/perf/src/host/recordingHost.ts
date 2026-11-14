import type { RGBA } from '@repo/paint';
import type { RenderCoreHost } from '@repo/renderer/render-core/RenderCoreHost';
import { HEADER_FLAGS, HEADER_SIZE } from '@repo/renderer/render-core/generated/deltaLayoutV2';

/**
 * Byte offset of the delta header's `flags` u16, per `schema/delta-v2.json`. No generated
 * offset constant exists for the top-level header (only the bit mask `HEADER_FLAGS.BULK`), so
 * this is pinned here against the same schema the writer is pinned against.
 */
const DELTA_HEADER_FLAGS_OFFSET = 10;

/**
 * Byte offset of the delta header's `count` u32. `DeltaSerializerV2` computes this internally
 * but only ever surfaces it inside a `devTrace(...)` closure, never a return value — so it's
 * read here from the same bytes this host already receives, at this fixed offset.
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
  /** Summed record `count` (UPSERT + REMOVE + REORDER) across every `applyDeltas` buffer —
   *  distinct from `deltaBytes`. */
  deltaRecords: number;
  /** Summed `byteLength` across every `setChrome` push. */
  chromeBytes: number;
  /** `render` invocations. */
  renderCalls: number;
  /** `setViewport` invocations. Counted for host-seam completeness but deliberately NOT one of
   *  `collect.ts`'s `PERF_METRICS` — no committed script needs it distinct from
   *  `framesSignalled`. Kept on `HostCounts` for a future viewport-focused metric to read. */
  viewportPushes: number;
  /** Modifier commands crossing the host seam. A shared group definition and a scalar group
   *  update each count once; the legacy per-node calls each count once. */
  modifierPushes: number;
  /** Node ids crossing the host seam in modifier commands. Per-node calls contribute one,
   *  a group definition contributes its membership length, and scalar group updates contribute
   *  zero. This separates one-time O(N) membership from O(1) steady-state updates. */
  modifierIds: number;
  /** `cleanModifiers` invocations. Counted for seam completeness but NOT one of `PERF_METRICS`:
   *  it reads exactly 1 per gesture whatever the scene or selection size, and an extra clean
   *  forces a reapply-everything pass that `modifierPushes` already registers. */
  modifierCleans: number;
  /** `registerProgram` invocations: program definitions pushed on the resource channel. A
   *  re-registration of a changed definition counts again. */
  programRegistrations: number;
  /** Distinct program wire ids those registrations carried since the last reset — read from
   *  the payload's leading u32, the id the scene delta's program usages name. Equal to
   *  `programRegistrations` exactly when no definition was pushed twice. */
  programWireIdsRegistered: number;
  /** `unregisterProgram` invocations. */
  programUnregistrations: number;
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
    modifierPushes: 0,
    modifierIds: 0,
    modifierCleans: 0,
    programRegistrations: 0,
    programWireIdsRegistered: 0,
    programUnregistrations: 0,
  };
}

/**
 * A `RenderCoreHost` that counts what crossed the seam instead of rasterizing — the measuring
 * instrument this harness reads, not a stub (zeros for everything would silently measure half
 * the system). Every REQUIRED member is implemented so the engine's frame loop runs end to
 * end; every member left off is OPTIONAL and already guarded by callers (`core?.member`).
 * `textLayoutMetrics` is DELIBERATELY absent, not merely unimplemented: with no metrics
 * transport installed, the engine's text-intrinsic geometry stage returns an empty plan rather
 * than faking a capability nothing here backs.
 */
export function createRecordingHost(): {
  host: RenderCoreHost;
  counts: HostCounts;
  reset: () => void;
} {
  const counts = zeroCounts();
  /** Wire ids registered since the last reset; backs `programWireIdsRegistered`. */
  const registeredWireIds = new Set<number>();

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
    setModifier(_internedId: number, _tx: number, _ty: number): void {
      counts.modifierPushes += 1;
      counts.modifierIds += 1;
    },
    setModifierGroup(internedIds: Uint32Array, _tx: number, _ty: number): void {
      counts.modifierPushes += 1;
      counts.modifierIds += internedIds.length;
    },
    updateModifierGroup(_tx: number, _ty: number): void {
      counts.modifierPushes += 1;
    },
    setModifierBox(
      _internedId: number,
      _x: number,
      _y: number,
      _w: number,
      _h: number,
      _rotation: number,
      _skew: number,
      _flipHorizontal: boolean,
    ): void {
      counts.modifierPushes += 1;
      counts.modifierIds += 1;
    },
    setModifierCorner(
      _internedId: number,
      _r0: number,
      _r1: number,
      _r2: number,
      _r3: number,
    ): void {
      counts.modifierPushes += 1;
      counts.modifierIds += 1;
    },
    cleanModifiers(): void {
      counts.modifierCleans += 1;
    },
    registerFont(): void {},
    registerAsset(): void {},
    registerProgram(bytes: Uint8Array): void {
      counts.programRegistrations += 1;
      if (bytes.byteLength >= 4) {
        const wireId = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        ).getUint32(0, true);
        registeredWireIds.add(wireId);
        counts.programWireIdsRegistered = registeredWireIds.size;
      }
    },
    unregisterProgram(_wireId: number): void {
      counts.programUnregistrations += 1;
    },
    registerAnimationClip(): void {},
    layoutSnapshot(_nodeId: number): Uint8Array | null {
      // Honest cache-miss: no render-core pre-pass runs against this host; callers
      // already fall back to in-thread layout on a miss.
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
      // Mutates `counts` in place via `zeroCounts()` rather than replacing the
      // reference — the caller destructured it once and reads through that binding.
      Object.assign(counts, zeroCounts());
      registeredWireIds.clear();
    },
  };
}
