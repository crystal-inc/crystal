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
 * Per-kind + per-op draw tally for ONE frame — the drill-down attribution behind
 * a profiler spike. Mirrors render-core's `metrics::PaintBreakdown`. Captured every
 * frame (cheap saturating counters) but NOT a headline number: the profiler shows
 * it only when the user clicks into a spike. `rect`…`text` count SHAPES painted
 * (per node kind); `solidFills`…`blurLayers` count the draw OPERATIONS those shapes
 * issued (one shape can emit several — e.g. a frame with a fill, a stroke, a clip,
 * and a drop shadow bumps four op counters + `frame`).
 */
export interface PaintBreakdown {
  // ── per-kind shapes painted this frame ──
  rect: number;
  frame: number;
  ellipse: number;
  line: number;
  arrow: number;
  path: number;
  slice: number;
  section: number;
  image: number;
  instance: number;
  text: number;
  // ── per-op draw operations this frame ──
  solidFills: number;
  gradientFills: number;
  strokes: number;
  glyphRuns: number;
  imageDraws: number;
  clips: number;
  dropShadows: number;
  innerShadows: number;
  blurLayers: number;
}

/** All-zero {@link PaintBreakdown} — the default when a buffer predates the block. */
export const PAINT_BREAKDOWN_ZERO: PaintBreakdown = {
  rect: 0,
  frame: 0,
  ellipse: 0,
  line: 0,
  arrow: 0,
  path: 0,
  slice: 0,
  section: 0,
  image: 0,
  instance: 0,
  text: 0,
  solidFills: 0,
  gradientFills: 0,
  strokes: 0,
  glyphRuns: 0,
  imageDraws: 0,
  clips: 0,
  dropShadows: 0,
  innerShadows: 0,
  blurLayers: 0,
};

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
  // ── snapshot-pool diagnostics (bake-together investigation) ────────────────
  /**
   * Per-element EFFECT-LEAF snapshot bytes — the unified SnapshotPool's
   * `SnapshotKey::EffectLeaf` share (mirrors render-core `VramReport.snapshot_est`).
   * The VRAM term we're confirming as the ~1.2GB overflow cause: each shadowed/
   * blurred leaf holds its own padded texture ON TOP of the tiles that blit it.
   * Part of {@link vramResourceBytes}.
   */
  vramSnapshotEst: number;
  /** Cached `EffectLeaf` snapshot entries (how many per-element effect textures). */
  snapshotLeafCount: number;
  /** Cached `Variant` (instance) snapshot entries. */
  snapshotVariantCount: number;
  /** Scene nodes with ≥1 visible effect (bake candidates; leafCount ≤ this). */
  effectNodeCount: number;
  // ── ghost / stale-tile detection (bake_scale-mismatch bug) ─────────────────
  /** Cached tiles composed to the screen this frame (denominator for ghosts). */
  tilesBlitted: number;
  /**
   * Of {@link tilesBlitted}, how many were drawn with a STALE bake factor — tiles
   * baked at a different scale than the current band, stretch-blitted as ghosts.
   * Non-zero during a zoom is normal; non-zero on the LAST frame before the loop
   * sleeps = the screen is stuck showing ghosts (the "larger element reappears").
   */
  staleTilesBlitted: number;
  /** Stale tiles the post-paint ghost-prune dropped this frame. */
  ghostsPruned: number;
  /** `bake_scale × 1000` (the scale tiles are baked at). */
  bakeScaleMilli: number;
  /** `viewport.scale × 1000` (the live on-screen scale). */
  liveScaleMilli: number;
  // ── content-staleness detection (drag-trail / "ślad" bug) ──────────────────
  /**
   * Visible cached tiles whose PAINTED content no longer matches the live scene
   * this frame: the per-tile content fingerprint (node-set + effective geometry)
   * stamped at bake ≠ recomputed now. A node moved / resized inside the tile's
   * region but the tile was never re-baked, so it blits stale pixels — THE direct
   * signal for a drag trail / "weird trail left behind". Non-zero on the LAST
   * frame before the loop sleeps = a trail is STUCK on screen (re-bake never
   * fired). Cross-check against {@link visibleCachedTiles} for the ratio.
   */
  staleContentTiles: number;
  /** Cached tiles projecting on-screen this frame — denominator for {@link staleContentTiles}. */
  visibleCachedTiles: number;
  // ── phantom-pixel detection (general correctness probe, opt-in) ────────────
  /**
   * GENERAL phantom-content count: pixels where a visible cached tile differs from
   * a FRESH, clean re-bake of the same tile (beyond an AA threshold). Non-zero =
   * the screen shows content a correct render would NOT produce — a drag/pan TRAIL,
   * a ghost, stale residue (or, inversely, missing content). Unlike the scene/scale/
   * content-hash metrics, this compares actual PIXELS, so it catches paint-
   * correctness bugs invisible to those. Runs only while the phantom-check toggle is
   * on AND the view is at rest; tiles with ASYNC content (images / text / instances
   * / effects) are excluded to avoid FOUT/decode false positives. 0 when off — pair
   * with {@link phantomChecked} to tell "verified clean" from "not checked".
   */
  phantomPixels: number;
  /** `1` if the phantom probe actually RAN this frame (toggle on + at rest), else `0`. */
  phantomChecked: number;
  /**
   * µs spent in the phantom-pixel probe this frame — its OWN per-pass timing,
   * counted toward render cost but NOT folded into {@link tilePaintUs}. The probe
   * re-bakes every visible sync tile + reads each back (real main-thread work); the
   * split keeps enabling it from making tile-paint read as scene cost. 0 when off.
   */
  phantomUs: number;
  // ── paint breakdown (per-kind + per-op draw tally, drill-down attribution) ──
  /**
   * The per-kind + per-op draw tally for this frame ({@link PaintBreakdown}). Always
   * present (zero-filled when the wasm predates the block); surfaced in the profiler
   * only when the user drills into a spike. Tells WHAT the paint pass drew — which
   * node kinds, how many fills / strokes / glyph runs / shadows / clips / blur layers
   * — so a `tilePaintUs` spike has an explanation, not just a magnitude.
   */
  paint: PaintBreakdown;
  // ── text pre-pass instrumentation (layout-cull investigation) ──────────────
  /**
   * Text nodes the `layout_text_nodes` pre-pass ITERATED this frame — the O(N) scan
   * cost driver behind {@link textLayoutUs}. Scales with the doc's text-node count,
   * not with how many actually changed.
   */
  textNodesScanned: number;
  /**
   * Of {@link textNodesScanned}, how many were actually (re)LAID OUT this frame
   * (cache-miss). A frame with `scanned` large but `laidOut` ~0 is PURE scan
   * overhead — the pre-pass paying O(all text) to lay out O(0). The direct proof
   * that the text cost is unconditional, not proportional to real layout work.
   */
  textNodesLaidOut: number;
  /**
   * Previous-generation tile snapshots still live at frame end — the coverage-aware
   * retain under-layer that bridges the zoom-settle so the periphery never blanks.
   * > 0 during a settle = the retain is active + covering; 0 while
   * {@link blankVisibleTiles} > 0 = it isn't populating (settle path not firing, or a
   * stale wasm without this code).
   */
  retainedTiles: number;
}

/**
 * Fixed serialized byte size of the `read_frame_metrics` buffer. MUST match the
 * Rust `FRAME_METRICS_BYTES` constant in `wasm_api.rs`: 15 × u32 (the 14 frame
 * counters + `vramResourceCount`) = 60 bytes, then 6 × f64 VRAM byte figures =
 * 48 bytes ⇒ 108, then 11 × u32 per-pass timing µs ⇒ 152, then 3 × u32
 * (`imageUploads` / `blankVisibleTiles` / `blitStretchMilli`) ⇒ 164, then the
 * bake-together snapshot diagnostics: 1 × f64 `vramSnapshotEst` ⇒ 172 and 3 × u32
 * counts ⇒ 184, then 5 × u32 ghost / stale-tile detection counters ⇒ 204, then
 * 2 × u32 content-staleness counters (`staleContentTiles` / `visibleCachedTiles`)
 * ⇒ 212, then 2 × u32 phantom-pixel counters (`phantomPixels` / `phantomChecked`)
 * ⇒ 220, then 1 × u32 `phantomUs` ⇒ 224, then the 20 × u32 paint-breakdown
 * counters (11 per-kind + 9 per-op draw tally) ⇒ 304. Every addition is appended
 * at the END so pre-existing offsets stay put. NOT versioned (fixed layout); the
 * length check below is the drift guard.
 */
export const FRAME_METRICS_BYTES = 316;

/**
 * Layout size through the paint-breakdown block (offset 304). The text pre-pass
 * instrumentation counters (offsets >= 304) are read only when present, so this
 * reader stays compatible with a wasm built before they existed (304-byte
 * readback) — `textNodesScanned` / `textNodesLaidOut` default to 0.
 */
export const FRAME_METRICS_PAINT_BYTES = 304;

/**
 * Layout size through the text pre-pass block (offset 312). `retainedTiles` (offset
 * >= 312) is read only when present, so this reader stays compatible with a wasm
 * built before it existed (312-byte readback) — `retainedTiles` defaults to 0.
 */
export const FRAME_METRICS_TEXT_BYTES = 312;

/**
 * The phantom-pixel-counters layout size (through `phantomChecked`). `phantomUs`
 * (offset >= 220) is read only when present, so this reader stays compatible with a
 * wasm built before it existed (220-byte readback) — `phantomUs` defaults to 0.
 */
export const FRAME_METRICS_PHANTOM_BYTES = 220;

/**
 * The phantom-timing layout size (everything through `phantomUs`). The paint-
 * breakdown block (offsets ≥ 224) is read only when present, so this reader stays
 * compatible with a wasm built before it existed (224-byte readback) — the whole
 * {@link PaintBreakdown} defaults to all-zero.
 */
export const FRAME_METRICS_PHANTOM_US_BYTES = 224;

/**
 * The snapshot-diagnostics layout size (everything through `effectNodeCount`).
 * The ghost / stale-tile detection counters (offsets ≥ 184) are read only when
 * present, so this reader is compatible with a wasm built before they existed.
 */
export const FRAME_METRICS_SNAPSHOT_BYTES = 184;

/**
 * The ghost / stale-tile layout size (everything through `liveScaleMilli`). The
 * content-staleness counters (offsets ≥ 204) are read only when present, so this
 * reader stays compatible with a wasm built before they existed (204-byte
 * readback) — the new fields default to 0.
 */
export const FRAME_METRICS_GHOST_BYTES = 204;

/**
 * The content-staleness layout size (everything through `visibleCachedTiles`).
 * The phantom-pixel counters (offsets ≥ 212) are read only when present, so this
 * reader stays compatible with a wasm built before they existed (212-byte
 * readback) — `phantomPixels` / `phantomChecked` default to 0.
 */
export const FRAME_METRICS_CONTENT_BYTES = 212;

/**
 * The pre-diagnostics layout size (everything through `blitStretchMilli`). A
 * buffer at least this long is always parseable; the bake-together snapshot
 * diagnostics (offsets ≥ 164) are read only when present, so this reader stays
 * compatible with an older 164-byte wasm readback (new fields default to 0).
 */
export const FRAME_METRICS_BASE_BYTES = 164;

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
 *   156  u32   blankVisibleTiles
 *   160  u32   blitStretchMilli     (live/bake × 1000; blur proxy)
 *   ── snapshot-pool diagnostics (bake-together investigation) ──
 *   164  f64   vramSnapshotEst      (per-element EFFECT-LEAF snapshot bytes)
 *   172  u32   snapshotLeafCount
 *   176  u32   snapshotVariantCount
 *   180  u32   effectNodeCount
 *   ── ghost / stale-tile detection (bake_scale-mismatch bug) ──
 *   184  u32   tilesBlitted
 *   188  u32   staleTilesBlitted    (ghosts on screen this frame)
 *   192  u32   ghostsPruned
 *   196  u32   bakeScaleMilli       (bake_scale × 1000)
 *   200  u32   liveScaleMilli       (viewport.scale × 1000)
 *   ── content-staleness detection (drag-trail / "ślad" bug) ──
 *   204  u32   staleContentTiles    (visible tiles whose painted content ≠ live scene)
 *   208  u32   visibleCachedTiles   (denominator: cached tiles on-screen)
 *   ── phantom-pixel detection (general correctness probe, opt-in) ──
 *   212  u32   phantomPixels        (pixels where a cached tile ≠ its clean re-bake)
 *   216  u32   phantomChecked       (1 if the probe ran this frame, else 0)
 *   220  u32   phantomUs            (probe timing — its own pass, not folded into tilePaint)
 *   ── paint breakdown (per-kind + per-op draw tally → snap.paint) ──
 *   224  u32   paint.rect           ┐ 11 per-KIND shape counts
 *   …                               ┘ (frame, ellipse, line, arrow, path, slice, section, image, instance, text)
 *   268  u32   paint.solidFills     ┐ 9 per-OP draw counts
 *   …                               ┘ (gradientFills, strokes, glyphRuns, imageDraws, clips, dropShadows, innerShadows, blurLayers)
 *   300  u32   paint.blurLayers     (last; 304 = FRAME_METRICS_BYTES)
 *
 * Length-tolerant by design (append-only readback): a buffer at least
 * {@link FRAME_METRICS_BASE_BYTES} long is parsed; the bake-together snapshot
 * diagnostics (offsets ≥ 164) are read only when the buffer carries them, so a
 * parser paired with an OLDER wasm (164-byte readback) still works — the new
 * fields default to 0. Only a buffer shorter than the base throws (real drift).
 */
export function parseFrameMetrics(buf: ArrayBuffer): FrameMetricsSnapshot {
  if (buf.byteLength < FRAME_METRICS_BASE_BYTES) {
    throw new Error(
      `frame-metrics buffer too short: got ${buf.byteLength}, need ${FRAME_METRICS_BASE_BYTES}`,
    );
  }
  const view = new DataView(buf);
  const hasSnapshotDiag = buf.byteLength >= FRAME_METRICS_SNAPSHOT_BYTES;
  const hasGhostDiag = buf.byteLength >= FRAME_METRICS_GHOST_BYTES;
  const hasContentDiag = buf.byteLength >= FRAME_METRICS_CONTENT_BYTES;
  const hasPhantomDiag = buf.byteLength >= FRAME_METRICS_PHANTOM_BYTES;
  const hasPhantomUs = buf.byteLength >= FRAME_METRICS_PHANTOM_US_BYTES;
  const hasPaint = buf.byteLength >= FRAME_METRICS_PAINT_BYTES;
  const hasTextInstr = buf.byteLength >= FRAME_METRICS_TEXT_BYTES;
  const hasRetain = buf.byteLength >= FRAME_METRICS_BYTES;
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
    vramSnapshotEst: hasSnapshotDiag ? view.getFloat64(164, true) : 0,
    snapshotLeafCount: hasSnapshotDiag ? view.getUint32(172, true) : 0,
    snapshotVariantCount: hasSnapshotDiag ? view.getUint32(176, true) : 0,
    effectNodeCount: hasSnapshotDiag ? view.getUint32(180, true) : 0,
    tilesBlitted: hasGhostDiag ? view.getUint32(184, true) : 0,
    staleTilesBlitted: hasGhostDiag ? view.getUint32(188, true) : 0,
    ghostsPruned: hasGhostDiag ? view.getUint32(192, true) : 0,
    bakeScaleMilli: hasGhostDiag ? view.getUint32(196, true) : 0,
    liveScaleMilli: hasGhostDiag ? view.getUint32(200, true) : 0,
    staleContentTiles: hasContentDiag ? view.getUint32(204, true) : 0,
    visibleCachedTiles: hasContentDiag ? view.getUint32(208, true) : 0,
    phantomPixels: hasPhantomDiag ? view.getUint32(212, true) : 0,
    phantomChecked: hasPhantomDiag ? view.getUint32(216, true) : 0,
    phantomUs: hasPhantomUs ? view.getUint32(220, true) : 0,
    paint: hasPaint ? readPaintBreakdown(view) : { ...PAINT_BREAKDOWN_ZERO },
    textNodesScanned: hasTextInstr ? view.getUint32(304, true) : 0,
    textNodesLaidOut: hasTextInstr ? view.getUint32(308, true) : 0,
    retainedTiles: hasRetain ? view.getUint32(312, true) : 0,
  };
}

/**
 * Read the 20-u32 paint-breakdown block (offset 224) into a {@link PaintBreakdown}.
 * Order MUST match the Rust packing in `wasm_api.rs` `read_frame_metrics` — 11
 * per-kind counts, then 9 per-op counts. Only called when the buffer carries the
 * block (`buf.byteLength >= FRAME_METRICS_BYTES`).
 */
function readPaintBreakdown(view: DataView): PaintBreakdown {
  let o = FRAME_METRICS_PHANTOM_US_BYTES; // 224 — first paint counter
  const u = (): number => {
    const v = view.getUint32(o, true);
    o += 4;
    return v;
  };
  return {
    rect: u(),
    frame: u(),
    ellipse: u(),
    line: u(),
    arrow: u(),
    path: u(),
    slice: u(),
    section: u(),
    image: u(),
    instance: u(),
    text: u(),
    solidFills: u(),
    gradientFills: u(),
    strokes: u(),
    glyphRuns: u(),
    imageDraws: u(),
    clips: u(),
    dropShadows: u(),
    innerShadows: u(),
    blurLayers: u(),
  };
}
