import type { NativeGpuMetrics } from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';
import type { GpuFrameTiming } from '@repo/renderer/render-core/gpu/gpuFrameTiming';

/**
 * GPU TIME on the native host.
 *
 * Where the web path has to ask for `EXT_disjoint_timer_query_webgl2` and falls
 * back to a labelled upper bound when it is absent, Metal exposes the real thing
 * on the presenting command buffer. So this is always a MEASUREMENT — never the
 * `kind: 'bound'` variant — and it uses the same `gpuMs` field as the web number
 * so the two platforms compare directly.
 *
 * Three states, and none of them is a bare zero. A target with no command queue
 * cannot bracket anything and says `unsupported`; a target that can but has not
 * had a bracket complete says `warming-up`. Reporting either as `0 ms` would say
 * the GPU was free, which is the collapse the whole native-honesty work exists to
 * remove.
 *
 * Rust side: `packages/render-core/src/native_api/gpu_metrics.rs`.
 */

/** Serialized size of the appended block. Mirrors `NATIVE_GPU_METRICS_BYTES`. */
export const NATIVE_GPU_METRICS_BYTES = 28;

/** ASCII `NGP1`, little-endian. Mirrors `NATIVE_GPU_METRICS_MAGIC`. */
export const NATIVE_GPU_METRICS_MAGIC = 0x3150474e;

/** This target cannot measure GPU time. NOT "the GPU was free". */
export const GPU_TIMING_UNSUPPORTED = 0;
/** This target can measure GPU time; no bracket has completed yet. */
export const GPU_TIMING_WARMING_UP = 1;
/** `gpuUs` is a real GPU-side elapsed time for `frameId`. */
export const GPU_TIMING_MEASURED = 2;

/**
 * The shape itself lives in `@repo/renderer` beside the rest of the frame-metrics
 * vocabulary, because that is where the profiler reads it from. This module owns
 * the WIRE — how the block identifies itself and how its bytes decode.
 */
export type { NativeGpuMetrics } from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';

/** Decode the block at `offset`, or `null` when the magic does not match. */
function readBlockAt(
  buf: ArrayBuffer,
  offset: number,
): NativeGpuMetrics | null {
  if (offset < 0 || offset + NATIVE_GPU_METRICS_BYTES > buf.byteLength)
    return null;
  const view = new DataView(buf, offset, NATIVE_GPU_METRICS_BYTES);
  if (view.getUint32(0, true) !== NATIVE_GPU_METRICS_MAGIC) return null;
  const state = view.getUint32(4, true);
  const gpuUs = view.getUint32(8, true);
  return {
    state,
    gpuMs: state === GPU_TIMING_MEASURED ? gpuUs / 1000 : null,
    frameId: view.getUint32(12, true),
    lagFrames: view.getUint32(16, true),
    sampledFrames: view.getUint32(20, true),
    droppedSamples: view.getUint32(24, true),
  };
}

/**
 * Find and decode the GPU block in a `read_frame_metrics` reply.
 *
 * `expectedOffset` is where it should sit — immediately after the shared
 * fixed-layout block. The magic is checked rather than trusted to position: if
 * the shared layout grows without this constant moving with it, a positional
 * reader would decode someone else's counters as frame times. On a mismatch the
 * block is searched for, so a skew degrades to a slower read rather than to
 * plausible nonsense.
 */
export function parseNativeGpuMetrics(
  buf: ArrayBuffer,
  expectedOffset: number,
): NativeGpuMetrics | null {
  const atExpected = readBlockAt(buf, expectedOffset);
  if (atExpected) return atExpected;
  for (
    let offset = 0;
    offset + NATIVE_GPU_METRICS_BYTES <= buf.byteLength;
    offset += 4
  ) {
    const found = readBlockAt(buf, offset);
    if (found) return found;
  }
  return null;
}

/**
 * Project a measured native GPU sample onto the SHARED `GpuFrameTiming` shape,
 * so the overlay reads one type on both hosts. `null` for a state that has no
 * number to report — the caller shows "unsupported" or "warming up", never a
 * zero.
 */
export function nativeGpuFrameTiming(
  metrics: NativeGpuMetrics | null,
): GpuFrameTiming | null {
  if (!metrics || metrics.gpuMs === null) return null;
  return {
    kind: 'measured',
    method: 'metal-command-buffer',
    frameId: metrics.frameId,
    lagFrames: metrics.lagFrames,
    gpuMs: metrics.gpuMs,
  };
}
