/**
 * The renderer-v2 frame-metrics read-back (8a.3) — the WASM/WebGL VALIDATION
 * surface for the phase-8 measurement harness.
 *
 * render-core's `read_frame_metrics()` wasm export packs the LAST `render`
 * frame's per-frame counters (`FrameMetrics`) PLUS the current `VramReport` into
 * ONE fixed-size little-endian buffer, returned by pointer. The spike HUD polls
 * it after each frame; a "run bench script" replays the same camera phases as the
 * native `examples/bench.rs` and dumps the per-frame snapshots so the wasm
 * numbers are diffable against the native baselines.
 *
 * {@link parseFrameMetrics} is PURE so it can be unit-tested against a hand-built
 * buffer that pins this decoder to the Rust encoder's byte layout — any drift
 * fails the test instead of silently mis-reading the heap.
 */

/**
 * One frame's measurement snapshot. The 14 per-frame `FrameMetrics` counters
 * (counts) plus the `VramReport` figures (GPU resource cache + per-pool
 * attributed estimate, in bytes). Mirrors render-core's `metrics::FrameMetrics`
 * + `metrics::VramReport`.
 */
export interface FrameMetricsSnapshot {
  /** Frame outcome: `0` Full (schedule drained), `1` Partial (budget hit). */
  frameType: number;
  /** Tiles actually painted this frame. */
  tilesPainted: number;
  /** Tiles still scheduled but unpainted when the frame ended (`0` on Full). */
  tilesPendingRemaining: number;
  /** Scheduled tiles whose texture was already resident (cache hits). */
  cacheHits: number;
  /** Scheduled tiles with no resident texture (fresh rasterizations). */
  cacheMisses: number;
  /** Tiles actually rasterized this frame (the paint closure ran). */
  tilesRerastered: number;
  /** Texture-pool evictions this frame. */
  evictions: number;
  /** `save_layer` calls the paint walk made this frame. */
  saveLayers: number;
  /** Effect layers BUILT this frame (shadow chains + layer blur). */
  effectRebakes: number;
  /** Variant SNAPSHOTS baked this frame (re-bakes; a cached/shared blit is 0). */
  instanceRebakes: number;
  /** Candidate nodes VISITED across all painted tiles — the tiling-gate number. */
  paintWalkNodes: number;
  /** `1` if the timesliced settle-reindex cursor was active this frame. */
  reindexActive: number;
  /** Image-asset decodes performed in the decode pre-pass this frame. */
  imageDecodes: number;
  /** Microseconds spent in `apply_deltas` since the last frame reset. */
  deltaApplyUs: number;
  /** Skia resource-cache live resource COUNT (ground truth). */
  vramResourceCount: number;
  /** Skia resource-cache live BYTES — the GATE number. */
  vramResourceBytes: number;
  /** Skia resource-cache PURGEABLE bytes (subset of resourceBytes). */
  vramPurgeableBytes: number;
  /** Attributed tile-pool bytes (exact: tileCount × TILE_BYTES). */
  vramTileEst: number;
  /** Attributed instance-snapshot bytes. */
  vramInstanceEst: number;
  /** Attributed decoded-image bytes (incl. mip overhead). */
  vramImageEst: number;
  /** Diagnostic residual (resourceBytes − known pools, clamped at 0). */
  vramTextAtlasResidual: number;
  // ── per-pass frame timing (dev-tools profiler), all µs ─────────────────────
  /** µs in the timesliced settle-reindex slice (~0 with no reindex in flight). */
  reindexUs: number;
  /** µs decoding referenced image assets in the pre-pass. */
  decodeUs: number;
  /** µs baking referenced variant snapshots in the pre-pass. */
  instanceSnapshotUs: number;
  /** µs laying out text nodes in the pre-pass. */
  textLayoutUs: number;
  /** µs baking effect-leaf snapshots in the pre-pass. */
  effectBakeUs: number;
  /** µs in the per-tile paint loop (the BIG pass; ~0 on a pure pan). */
  tilePaintUs: number;
  /** µs composing cached tiles onto the screen (incl. canvas background). */
  blitVisibleUs: number;
  /** µs in the backgroundBlur backdrop pass (~0 with no backdrop nodes). */
  blitBackdropUs: number;
  /** µs in the screen-space chrome pass (~0 with empty chrome). */
  blitChromeUs: number;
  /** µs in the GPU flush_and_submit (command-buffer submit). */
  flushSubmitUs: number;
  /** µs for the WHOLE render() call (≈ Σ per-pass µs + glue slop). */
  totalFrameUs: number;
  /**
   * Image GPU-texture (re)uploads this frame (8e.2). Distinct from
   * {@link imageDecodes}: a re-upload after eviction / a zoom-band crossing
   * uploads WITHOUT decoding. Capped per frame by the upload timeslice budget;
   * the profiler reads this to confirm the upload-thrash pass dropped to ~0
   * after the footprint-downscale fix.
   */
  imageUploads: number;
  /**
   * Visible tiles with NO cached texture at this frame's schedule time — content
   * the user SEES blank until the frame paints it. Non-zero on a frame that wakes
   * after a long idle gap is the "tiles only appear on interaction" symptom made
   * measurable; 0 on a settled view means the whole visible region is cached.
   */
  blankVisibleTiles: number;
  /**
   * Blit STRETCH × 1000 (blur proxy): `live_scale / bake_scale × 1000`. 1000 =
   * tiles baked at the live scale (perfectly sharp); > 1000 = upscaled stale tiles
   * (blurry — e.g. 1400 = 1.4× soft); < 1000 = downscaled (sharp/supersampled).
   * Stuck > 1000 across a settled view = a re-tile that should have fired but
   * didn't (cross-check `reindexActive`). The direct zoom-sharpness signal.
   */
  blitStretchMilli: number;
}

/**
 * Fixed serialized byte size of the `read_frame_metrics` buffer. MUST match the
 * Rust `FRAME_METRICS_BYTES` constant in `wasm_api.rs`: 15 × u32 (the 14 frame
 * counters + `vramResourceCount`) = 60 bytes, then 6 × f64 VRAM byte figures =
 * 48 bytes ⇒ 108, then 11 × u32 per-pass timing µs (appended after VRAM so the
 * existing offsets stay put) = 44 bytes ⇒ 152, then 1 × u32 `imageUploads` (8e.2)
 * appended at the end ⇒ 156. This read-back is NOT versioned (a fixed layout, no
 * magic byte); the length check below is the drift guard, in lockstep with this
 * constant.
 */
export const FRAME_METRICS_BYTES = 164;

/**
 * Decode render-core's `read_frame_metrics` buffer into a typed snapshot.
 *
 * Byte layout (all little-endian — matches the layout table in `wasm_api.rs`'s
 * `read_frame_metrics`). Counts are u32; byte figures are f64:
 *
 *   off  type  field
 *   ───  ────  ─────────────────────────────────────────
 *     0  u32   frameType            (0 Full, 1 Partial)
 *     4  u32   tilesPainted
 *     8  u32   tilesPendingRemaining
 *    12  u32   cacheHits
 *    16  u32   cacheMisses
 *    20  u32   tilesRerastered
 *    24  u32   evictions
 *    28  u32   saveLayers
 *    32  u32   effectRebakes
 *    36  u32   instanceRebakes
 *    40  u32   paintWalkNodes
 *    44  u32   reindexActive        (0 / 1)
 *    48  u32   imageDecodes
 *    52  u32   deltaApplyUs
 *    56  u32   vramResourceCount
 *    60  f64   vramResourceBytes    (the GATE number)
 *    68  f64   vramPurgeableBytes
 *    76  f64   vramTileEst
 *    84  f64   vramInstanceEst
 *    92  f64   vramImageEst
 *   100  f64   vramTextAtlasResidual
 *   ── per-pass timing (dev-tools profiler), all u32 µs ──
 *   108  u32   reindexUs
 *   112  u32   decodeUs
 *   116  u32   instanceSnapshotUs
 *   120  u32   textLayoutUs
 *   124  u32   effectBakeUs
 *   128  u32   tilePaintUs
 *   132  u32   blitVisibleUs
 *   136  u32   blitBackdropUs
 *   140  u32   blitChromeUs
 *   144  u32   flushSubmitUs
 *   148  u32   totalFrameUs
 *   152  u32   imageUploads         (GPU (re)uploads this frame, 8e.2)
 *
 * A buffer shorter than {@link FRAME_METRICS_BYTES} throws — a short read means
 * the wasm export drifted from this parser, which we want to surface loudly.
 */
export function parseFrameMetrics(buf: ArrayBuffer): FrameMetricsSnapshot {
  if (buf.byteLength < FRAME_METRICS_BYTES) {
    throw new Error(
      `frame-metrics buffer too short: got ${buf.byteLength}, need ${FRAME_METRICS_BYTES}`,
    );
  }
  const view = new DataView(buf);
  return {
    frameType: view.getUint32(0, true),
    tilesPainted: view.getUint32(4, true),
    tilesPendingRemaining: view.getUint32(8, true),
    cacheHits: view.getUint32(12, true),
    cacheMisses: view.getUint32(16, true),
    tilesRerastered: view.getUint32(20, true),
    evictions: view.getUint32(24, true),
    saveLayers: view.getUint32(28, true),
    effectRebakes: view.getUint32(32, true),
    instanceRebakes: view.getUint32(36, true),
    paintWalkNodes: view.getUint32(40, true),
    reindexActive: view.getUint32(44, true),
    imageDecodes: view.getUint32(48, true),
    deltaApplyUs: view.getUint32(52, true),
    vramResourceCount: view.getUint32(56, true),
    vramResourceBytes: view.getFloat64(60, true),
    vramPurgeableBytes: view.getFloat64(68, true),
    vramTileEst: view.getFloat64(76, true),
    vramInstanceEst: view.getFloat64(84, true),
    vramImageEst: view.getFloat64(92, true),
    vramTextAtlasResidual: view.getFloat64(100, true),
    reindexUs: view.getUint32(108, true),
    decodeUs: view.getUint32(112, true),
    instanceSnapshotUs: view.getUint32(116, true),
    textLayoutUs: view.getUint32(120, true),
    effectBakeUs: view.getUint32(124, true),
    tilePaintUs: view.getUint32(128, true),
    blitVisibleUs: view.getUint32(132, true),
    blitBackdropUs: view.getUint32(136, true),
    blitChromeUs: view.getUint32(140, true),
    flushSubmitUs: view.getUint32(144, true),
    totalFrameUs: view.getUint32(148, true),
    imageUploads: view.getUint32(152, true),
    blankVisibleTiles: view.getUint32(156, true),
    blitStretchMilli: view.getUint32(160, true),
  };
}
