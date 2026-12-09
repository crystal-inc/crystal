import type { NativePresentMetrics } from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';
/**
 * THE CANVAS'S OWN FRAME on the native host.
 *
 * On this host `render()` posts a buffered frame over IPC and returns; the render
 * loop lives on its own thread and schedules itself. So the shell's inter-sample
 * delta is the COMMIT CADENCE — how often the product ships a frame — and the rate
 * the canvas actually presents at is invisible from JavaScript. render-core's
 * render thread measures its own cycle and APPENDS it to the `read_frame_metrics`
 * reply, after the shared fixed-layout block. This decodes that appendix.
 *
 * The shared decoder (`parseFrameMetrics` in `@repo/renderer`) is length-tolerant
 * and ignores trailing bytes, so one reply carries both and neither decoder needs
 * to know about the other. The block identifies itself with a magic rather than by
 * position alone: if the shared layout ever grows, a reader that assumed "the
 * bytes after 304" would silently decode someone else's counters as frame times.
 *
 * Rust side: `packages/render-core/src/native_api/present_metrics.rs`.
 */

/** Serialized size of the appended block. Mirrors `NATIVE_PRESENT_METRICS_BYTES`. */
export const NATIVE_PRESENT_METRICS_BYTES = 32;
const DISPLAY_BYTES = 24;
const RENDER_BANDS_BYTES = 4 + 32 * 4;
const DISPLAY_MAGIC = 0x314d444e; // NDM1

/** ASCII `NPM1`, little-endian. Mirrors `NATIVE_PRESENT_METRICS_MAGIC`. */
export const NATIVE_PRESENT_METRICS_MAGIC = 0x314d504e;

/**
 * One completed render-thread cycle, in milliseconds, plus two lifetime counters.
 *
 * ```text
 *  ── previous end_frame returned ──┐
 *                                   │  betweenFramesMs
 *            begin_frame entry ─────┤
 *                                   │  nextDrawableMs   (BLOCKS on backpressure)
 *            begin_frame returned ──┤
 *                                   │  renderMs
 *                 render returned ──┤
 *                                   │  presentMs
 *              end_frame returned ──┘
 *  └──────────── presentToPresentMs ─────────────────────────────────────────┘
 * ```
 *
 * The four phases sum to {@link presentToPresentMs} EXACTLY (the Rust recorder
 * rounds each instant once, so they tile the interval rather than nearly tiling
 * it) — with one documented exception: the very first presented frame has no
 * predecessor, so it reports a `0` interval alongside real phases rather than
 * inventing an interval measured from thread start.
 */
/**
 * The shape itself lives in `@repo/renderer` beside the rest of the frame-metrics
 * vocabulary, because that is where the profiler reads it from. This module owns
 * the WIRE — how the block identifies itself and how its bytes decode — and the
 * native host attaches the decoded value to the snapshot.
 */
export type { NativePresentMetrics } from '@repo/renderer/render-core/readback/FrameMetricsSnapshot';

/** The all-zero block — no cycle has completed (or the host predates the block). */
export const ZERO_NATIVE_PRESENT_METRICS: NativePresentMetrics = Object.freeze({
  presentToPresentMs: 0,
  betweenFramesMs: 0,
  nextDrawableMs: 0,
  renderMs: 0,
  presentMs: 0,
  presentedFrames: 0,
  missedDrawables: 0,
});

/**
 * Decode the native present block out of a `read_frame_metrics` reply. Returns
 * `null` when the reply does not carry one — "absent" is the honest answer, and a
 * frame time decoded out of somebody else's counters would be indistinguishable
 * from a real catastrophic one.
 *
 * `expectedOffset` is where the block SHOULD start: the shared layout's length.
 * If the magic is not there, the block is looked for at the TAIL, because it is
 * always the last thing in the reply. That second try is what makes a
 * shared-layout skew — a native binary built against one `FRAME_METRICS_BYTES`
 * and a decoder shipped against another — recover instead of silently reporting a
 * canvas that never presents. Both candidates are magic-checked, so neither can
 * decode noise.
 *
 * Wire layout (little-endian `u32`, microseconds; converted to ms here):
 *
 * ```text
 *  +0  magic (NPM1)       +16 renderUs
 *  +4  presentToPresentUs +20 presentUs
 *  +8  betweenFramesUs    +24 presentedFrames
 * +12  nextDrawableUs     +28 missedDrawables
 * ```
 */
export function parseNativePresentMetrics(
  buf: ArrayBuffer,
  expectedOffset: number,
): NativePresentMetrics | null {
  return (
    readBlockAt(buf, expectedOffset) ??
    readBlockAt(buf, buf.byteLength - NATIVE_PRESENT_METRICS_BYTES)
  );
}

function readBlockAt(
  buf: ArrayBuffer,
  offset: number,
): NativePresentMetrics | null {
  if (offset < 0 || buf.byteLength < offset + NATIVE_PRESENT_METRICS_BYTES)
    return null;
  const view = new DataView(buf, offset, NATIVE_PRESENT_METRICS_BYTES);
  if (view.getUint32(0, true) !== NATIVE_PRESENT_METRICS_MAGIC) return null;
  const ms = (byteOffset: number): number =>
    view.getUint32(byteOffset, true) / 1000;
  // NDM1 precedes NPM1 in builds that report Metal drawable confirmations.
  const display =
    offset >= DISPLAY_BYTES
      ? new DataView(buf, offset - DISPLAY_BYTES, DISPLAY_BYTES)
      : null;
  const bandsOffset = offset - DISPLAY_BYTES - RENDER_BANDS_BYTES;
  const bands =
    bandsOffset >= 0 && display?.getUint32(0, true) === DISPLAY_MAGIC
      ? new DataView(buf, bandsOffset, RENDER_BANDS_BYTES)
      : null;
  return {
    ...(bands?.getUint32(0, true) === 0x3148524e
      ? {
          // NRH1
          renderTimeBands: Array.from({ length: 32 }, (_, i) =>
            bands.getUint32(4 + i * 4, true),
          ),
        }
      : {}),
    ...(display?.getUint32(0, true) === DISPLAY_MAGIC
      ? {
          display: {
            observed: display.getUint32(4, true),
            displayed: display.getUint32(8, true),
            displayedFull: display.getUint32(12, true),
            latestTimeSeconds: display.getFloat64(16, true),
          },
        }
      : {}),
    presentToPresentMs: ms(4),
    betweenFramesMs: ms(8),
    nextDrawableMs: ms(12),
    renderMs: ms(16),
    presentMs: ms(20),
    presentedFrames: view.getUint32(24, true),
    missedDrawables: view.getUint32(28, true),
  };
}

/** Actual Metal display timestamps in callback order, independent of WebView progress. */
export function readDisplayHistory(buf: ArrayBuffer, offset: number) {
  if (offset < 0 || offset + 12 > buf.byteLength) return null;
  const view = new DataView(buf, offset);
  if (view.getUint32(0, true) !== 0x3148444e) return null; // NDH1
  const total = view.getUint32(4, true);
  const count = view.getUint32(8, true);
  if (count > 128 || count > total || 12 + count * 8 > view.byteLength)
    return null;
  const times = Array.from(
    { length: count },
    (_, i) => view.getFloat64(12 + i * 8, true) * 1000,
  );
  return { total, times };
}
