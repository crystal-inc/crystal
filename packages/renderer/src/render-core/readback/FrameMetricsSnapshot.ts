/**
 * Render-core frame-metrics read-back for profiler and measurement harnesses.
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
  /** LIVE effect chains built this frame (shadow chains + layer blur), per tile. */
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
  /** Skia BUDGETED context-cache resource count; not all device allocations. */
  vramResourceCount: number;
  /** Skia BUDGETED context-cache bytes; excludes unbudgeted/external allocations. */
  vramResourceBytes: number;
  /** Raw Skia cache purgeable bytes, including unbudgeted resources. Its scope
   * differs from vramResourceBytes; their difference is not exact pinned usage. */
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
  /**
   * µs laying out text nodes in the pre-pass (`layout_text_nodes`). DISJOINT from
   * {@link overrideTextUs} — the instance-override text pass is timed separately, so
   * the two never double-count.
   */
  textLayoutUs: number;
  /**
   * µs laying out INSTANCE-OVERRIDE text (`layout_override_text_nodes`) — the
   * `characters` override an instance applies to a text node inside its variant
   * subtree. Split out of {@link textLayoutUs} because the pass walks every
   * instance's variant subtree with no viewport cull and no budget: its cost scales
   * with the instance count, not with layout work actually done, and folded into the
   * base text timer that was indistinguishable from real text layout. ~0 in a
   * document with no overrides.
   */
  overrideTextUs: number;
  /** µs in the per-tile paint loop (the BIG pass; ~0 on a pure pan). */
  tilePaintUs: number;
  /** µs composing cached tiles onto the screen (incl. canvas background). */
  blitVisibleUs: number;
  /** µs in the screen-space chrome pass (~0 with empty chrome). */
  blitChromeUs: number;
  /** µs in the GPU flush_and_submit (command-buffer submit). */
  flushSubmitUs: number;
  /**
   * µs upgrading DEFERRED image assets after submit (`upgrade_deferred_assets`).
   * The placeholder-then-upgrade path decodes a never-decoded asset AFTER the visible
   * frame is submitted, and the FIRST such decode is budget-exempt — so this pass
   * alone can run into the hundreds of milliseconds on the frame that introduces a
   * heavy image, while every other timer stays small. ~0 once the referenced assets
   * are resident.
   */
  assetUpgradeUs: number;
  /**
   * µs in POST-FRAME CACHE HOUSEKEEPING: the CPU decoded-raster budget sweep, the
   * bake-factor / content-version prune back to the live texture pool, the ghost-tile
   * prune, and the retained-previous-generation coverage drain. Four full-map sweeps
   * that run unconditionally every frame, whose cost grows with the CACHE rather than
   * with the work the frame did.
   */
  housekeepingUs: number;
  /**
   * µs in the CROSS-POOL PRIORITY EVICTION. Near-free under the soft VRAM target
   * (one resource-cache read); once over it, a whole-pool walk plus GPU
   * synchronisation. Its own pass so "the frame went long because we were over the
   * VRAM target" is legible instead of appearing as unattributed time.
   */
  evictionUs: number;
  /**
   * µs in the CONTENT-STALENESS diagnostic scan that produces
   * {@link staleContentTiles} / {@link visibleCachedTiles}. Pure observability work
   * charged to every frame — measured so the instrument's own cost is visible rather
   * than hidden inside the frame total.
   */
  stalenessUs: number;
  /** µs for the WHOLE render() call (≈ Σ per-pass µs + {@link unattributedFrameUs}). */
  totalFrameUs: number;
  /**
   * µs of {@link totalFrameUs} that NO pass timer accounts for: `totalFrameUs − Σ(per-pass
   * timers inside render())`, saturating at 0.
   *
   * The honesty field. The pass list has never spanned the whole frame, and a step
   * nobody timed used to vanish into the frame total with no counter naming it. Small
   * = the passes explain the frame; LARGE = the pass list is incomplete and the
   * profiler now says so instead of hiding it.
   *
   * TWO THINGS IT IS NOT. It does not subtract {@link deltaApplyUs}, which times work
   * between frames, outside the `render()` bracket. And it is NOT a pass: it is
   * derived from `totalFrameUs`, so summing it alongside the passes (e.g. adding it to
   * the profiler's `renderCostUs`) would double-count the frame and re-import
   * `totalFrameUs`'s idle-wake inflation into a number chosen to avoid it.
   */
  unattributedFrameUs: number;
  /**
   * Animating agent-written programs on screen this logical frame: nodes whose
   * program reads the clock or steps a state pass, with a visible tile and a
   * short side of at least 48 device px. Each keeps the render loop awake and
   * repaints its visible tiles every frame; 0 means programs ask for no frames
   * by themselves.
   */
  programLiveVisible: number;
  /** Program sources compiled since the previous frame (compile-cache misses). */
  programCompiles: number;
  /** Program effect shaders built into tiles this frame. */
  programEffectBakes: number;
  /**
   * Program-effect content bakes made below the pixel density they feed (the
   * device's texture side or the per-bake pixel budget was hit).
   */
  programEffectDensityReductions: number;
  /**
   * Pointer-reading agent-written programs on screen this logical frame,
   * counted as {@link programLiveVisible} is. They repaint only when the
   * pointer changes; while 0 a pointer move needs no frame.
   */
  programPointerLiveVisible: number;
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
  /**
   * Size-derived upper estimate of previous-generation snapshots, already
   * represented in this context's resource-cache accounting. Never add it to
   * vramResourceBytes or interpret it as resident, pinned or reclaimed bytes.
   * null means the wire predates this field; absence is allowed on legacy host
   * implementations. Native cached replies retain their own earlier timeline.
   */
  vramRetainedEst?: number | null;
  /**
   * The render thread's OWN frame, on a host that has one. Present only on the
   * native host, where `render()` posts a frame to a self-scheduling thread and
   * returns — so nothing in this snapshot's other fields describes the rate the
   * canvas presents at.
   *
   * `null`/absent means "this host does not produce it", which is deliberately
   * distinguishable from a zero frame time: the same distinction the host
   * capability flags draw between "not measured here" and "free".
   *
   * The values ride as a self-identifying appendix on the same
   * `read_frame_metrics` reply and are decoded by the native host, which then
   * attaches them here. This decoder ignores trailing bytes, so neither side
   * needs to know the other's layout.
   */
  nativePresent?: NativePresentMetrics | null;
  /**
   * What the GPU spent on the frame, on a host that can ask it. Present only on
   * the native host, where the presenting `MTLCommandBuffer` carries real
   * GPU-side timestamps.
   *
   * The web host reports GPU timing on the per-frame SAMPLE instead, not here:
   * there it is a channel that resolves a frame or two late and can hand back
   * several at once, whereas here it rides on the same reply as everything else
   * the render thread already measured.
   */
  nativeGpu?: NativeGpuMetrics | null;
}

/**
 * The native GPU channel's reportable state — the number plus everything needed
 * to read it honestly.
 *
 * Three states and not one of them is a bare zero: a target with no command
 * queue cannot bracket anything (`unsupported`), and a target that can but has
 * not had a bracket complete is `warming up`. Reporting either as `0 ms` would
 * say the GPU was free, which is the collapse this whole surface exists to
 * remove.
 *
 * Declared here rather than in the native app for the same reason as
 * {@link NativePresentMetrics}: this is the renderer's metrics vocabulary, and
 * the native app produces the values.
 */
export interface NativeGpuMetrics {
  /** `0` unsupported, `1` warming up, `2` measured. Read this BEFORE `gpuMs`. */
  readonly state: number;
  /**
   * GPU-clock span between frame markers (ms); `null` unless measured.
   * Includes gaps while CPU prepares/submits drawing between those markers,
   * so this is an upper bound on GPU execution, not isolated GPU work time.
   */
  readonly gpuMs: number | null;
  /** The presented-frame ordinal this measurement belongs to. */
  readonly frameId: number;
  /** Presented frames at read time minus {@link frameId} — the join distance. */
  readonly lagFrames: number;
  /** Measurements taken since the render thread started. */
  readonly sampledFrames: number;
  /** Brackets abandoned — a climbing count means this target resists timing. */
  readonly droppedSamples: number;
}

/**
 * One completed render-thread cycle on the native host, in milliseconds.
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
 * The four phases TILE the interval exactly — `betweenFrames + nextDrawable +
 * render + present === presentToPresent`. Three of them would not: the loop
 * spends real time between frames applying commits and deltas, and a split that
 * omitted it would leave the largest bucket on a busy canvas unnamed.
 *
 * Declared here rather than in the native app because this is the renderer's
 * metrics vocabulary; the native app produces the values and attaches them.
 */
export interface NativePresentMetrics {
  /** Cumulative work counts for successful native submissions. Lower bounds in ms are
   * 0 through 15, then 16 through 256 in steps of 16. Final band has no upper bound. */
  readonly renderTimeBands?: readonly number[];
  /** Counts for drawables observed while native metrics sampling was active. */
  readonly display?: {
    readonly observed: number;
    readonly displayed: number;
    readonly displayedFull: number;
    /** Most recent positive Metal presentedTime, in host-clock seconds. Zero until confirmed. */
    readonly latestTimeSeconds: number;
  };
  /**
   * Time between consecutive render-thread submissions. Zero until the second submission.
   */
  readonly presentToPresentMs: number;
  /**
   * Previous present → this cycle's `begin_frame` entry: applying frame commits,
   * chrome and deltas, stepping exports, failed drawable attempts, and idle. The
   * loop's other life — not renderer work.
   */
  readonly betweenFramesMs: number;
  /**
   * The drawable acquisition, which Apple documents as BLOCKING on swapchain
   * backpressure. This is what separates "we are slow" from "we are being paced
   * by the display", and the two have completely different fixes.
   */
  readonly nextDrawableMs: number;
  /** `RenderState::render` — decode, text layout, tile paint, blit. */
  readonly renderMs: number;
  /** `end_frame` — `flush_and_submit` plus presenting the drawable. */
  readonly presentMs: number;
  /** Cycles that reached `end_frame` since the render thread started. */
  readonly presentedFrames: number;
  /** Cycles where `begin_frame` returned with no drawable. */
  readonly missedDrawables: number;
}

/**
 * Fixed serialized byte size of the `read_frame_metrics` buffer. MUST match the
 * Rust `FRAME_METRICS_BYTES` constant used by `wasm_api::frame` — the byte offsets are
 * enumerated field-by-field in the layout table below (u32 = 4, f64 = 8). The
 * writer and this reader are CO-DEPLOYED (same repo, dist rebuilt in the same
 * commit); the length-gate constants below guard a short buffer, they are NOT a
 * cross-version compatibility scheme.
 */
export const FRAME_METRICS_BYTES = 348;

/**
 * Layout size through the first program counters (`programLiveVisible` …
 * `programEffectBakes`). A buffer this long but shorter than
 * {@link FRAME_METRICS_PROGRAM_DENSITY_BYTES} is an older wasm:
 * `programEffectDensityReductions` reads 0.
 */
export const FRAME_METRICS_PROGRAM_BYTES = 340;

/**
 * Layout size through `programEffectDensityReductions`. A buffer this long but
 * shorter than {@link FRAME_METRICS_BYTES} is an older wasm:
 * `programPointerLiveVisible` reads 0.
 */
export const FRAME_METRICS_PROGRAM_DENSITY_BYTES = 344;

/**
 * Layout size through the frame-timing residual-closure block — everything that
 * existed before the program counters (`programLiveVisible` … `programEffectBakes`).
 * A buffer this long but shorter than {@link FRAME_METRICS_PROGRAM_BYTES} is an
 * older wasm: the program counters read 0.
 */
export const FRAME_METRICS_RESIDUAL_BYTES = 328;

/**
 * Layout size through the retained-VRAM f64 — everything that existed before the
 * frame-timing residual-closure block (`overrideTextUs` … `unattributedFrameUs`).
 * A buffer this long but shorter than {@link FRAME_METRICS_RESIDUAL_BYTES} is an
 * older wasm: the six residual fields read 0.
 */
export const FRAME_METRICS_PRE_RESIDUAL_BYTES = 304;

/**
 * Layout size through the paint-breakdown block (text pre-pass counters follow).
 */
export const FRAME_METRICS_PAINT_BYTES = 284;

/**
 * Layout size through the text pre-pass block (`retainedTiles` follows).
 */
export const FRAME_METRICS_TEXT_BYTES = 292;

/**
 * The phantom-pixel-counters layout size (through `phantomChecked`).
 */
export const FRAME_METRICS_PHANTOM_BYTES = 200;

/**
 * The phantom-timing layout size (everything through `phantomUs`); the paint-
 * breakdown block starts here.
 */
export const FRAME_METRICS_PHANTOM_US_BYTES = 204;

/**
 * The snapshot-diagnostics layout size (everything through `effectNodeCount`).
 */
export const FRAME_METRICS_SNAPSHOT_BYTES = 164;

/**
 * The ghost / stale-tile layout size (everything through `liveScaleMilli`).
 */
export const FRAME_METRICS_GHOST_BYTES = 184;

/**
 * The content-staleness layout size (everything through `visibleCachedTiles`).
 */
export const FRAME_METRICS_CONTENT_BYTES = 192;

/**
 * The pre-diagnostics layout size (everything through `blitStretchMilli`). A
 * buffer at least this long is always parseable; later blocks are read only
 * when the buffer carries them (short-buffer guard).
 */
export const FRAME_METRICS_BASE_BYTES = 156;

/**
 * Decode render-core's `read_frame_metrics` buffer into a typed snapshot.
 *
 * Byte layout (all little-endian — matches the packer used by `wasm_api::frame`'s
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
 *   124  u32   tilePaintUs
 *   128  u32   blitVisibleUs
 *   132  u32   blitChromeUs
 *   136  u32   flushSubmitUs
 *   140  u32   totalFrameUs
 *   144  u32   imageUploads         (GPU (re)uploads this frame, 8e.2)
 *   148  u32   blankVisibleTiles
 *   152  u32   blitStretchMilli     (live/bake × 1000; blur proxy)
 *   ── snapshot-pool diagnostics ──
 *   156  u32   snapshotVariantCount
 *   160  u32   effectNodeCount
 *   ── ghost / stale-tile detection (bake_scale-mismatch bug) ──
 *   164  u32   tilesBlitted
 *   168  u32   staleTilesBlitted    (ghosts on screen this frame)
 *   172  u32   ghostsPruned
 *   176  u32   bakeScaleMilli       (bake_scale × 1000)
 *   180  u32   liveScaleMilli       (viewport.scale × 1000)
 *   ── content-staleness detection (drag-trail / "ślad" bug) ──
 *   184  u32   staleContentTiles    (visible tiles whose painted content ≠ live scene)
 *   188  u32   visibleCachedTiles   (denominator: cached tiles on-screen)
 *   ── phantom-pixel detection (general correctness probe, opt-in) ──
 *   192  u32   phantomPixels        (pixels where a cached tile ≠ its clean re-bake)
 *   196  u32   phantomChecked       (1 if the probe ran this frame, else 0)
 *   200  u32   phantomUs            (probe timing — its own pass, not folded into tilePaint)
 *   ── paint breakdown (per-kind + per-op draw tally → snap.paint) ──
 *   204  u32   paint.rect           ┐ 11 per-KIND shape counts
 *   …                               ┘ (frame, ellipse, line, arrow, path, slice, section, image, instance, text)
 *   248  u32   paint.solidFills     ┐ 9 per-OP draw counts
 *   …                               ┘ (gradientFills, strokes, glyphRuns, imageDraws, clips, dropShadows, innerShadows, blurLayers)
 *   280  u32   paint.blurLayers
 *   284  u32   textNodesScanned
 *   288  u32   textNodesLaidOut
 *   292  u32   retainedTiles
 *   296  f64   vramRetainedEst      (upper estimate, not an additive pool)
 *   ── frame-timing residual closure: the five passes the renderer audit
 *      flagged as untimed, then the leftover made explicit ──
 *   304  u32   overrideTextUs       (layout_override_text_nodes — no cull, no budget)
 *   308  u32   assetUpgradeUs       (upgrade_deferred_assets — first decode budget-exempt)
 *   312  u32   evictionUs           (cross-pool eviction — GPU sync + whole-pool walk)
 *   316  u32   housekeepingUs       (post-frame cache sweeps)
 *   320  u32   stalenessUs          (count_content_staleness — the diagnostic's own cost)
 *   324  u32   unattributedFrameUs  (totalFrameUs − Σ passes)
 *   ── agent-written programs ──
 *   328  u32   programLiveVisible   (live program nodes on screen this logical frame)
 *   332  u32   programCompiles      (program sources compiled since the last frame)
 *   336  u32   programEffectBakes   (program effect shaders built into tiles)
 *   340  u32   programEffectDensityReductions (bakes below their pixel density)
 *   344  u32   programPointerLiveVisible (pointer-reading program nodes on screen; 348 = FRAME_METRICS_BYTES)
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
  const hasRetain = buf.byteLength >= 296; // through retainedTiles (the final f64 is not parsed)
  const hasResidual = buf.byteLength >= FRAME_METRICS_RESIDUAL_BYTES;
  const hasPrograms = buf.byteLength >= FRAME_METRICS_PROGRAM_BYTES;
  const hasProgramDensity =
    buf.byteLength >= FRAME_METRICS_PROGRAM_DENSITY_BYTES;
  const hasProgramPointer = buf.byteLength >= FRAME_METRICS_BYTES;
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
    overrideTextUs: hasResidual ? view.getUint32(304, true) : 0,
    tilePaintUs: view.getUint32(124, true),
    blitVisibleUs: view.getUint32(128, true),
    blitChromeUs: view.getUint32(132, true),
    flushSubmitUs: view.getUint32(136, true),
    assetUpgradeUs: hasResidual ? view.getUint32(308, true) : 0,
    housekeepingUs: hasResidual ? view.getUint32(316, true) : 0,
    evictionUs: hasResidual ? view.getUint32(312, true) : 0,
    stalenessUs: hasResidual ? view.getUint32(320, true) : 0,
    totalFrameUs: view.getUint32(140, true),
    unattributedFrameUs: hasResidual ? view.getUint32(324, true) : 0,
    programLiveVisible: hasPrograms ? view.getUint32(328, true) : 0,
    programCompiles: hasPrograms ? view.getUint32(332, true) : 0,
    programEffectBakes: hasPrograms ? view.getUint32(336, true) : 0,
    programEffectDensityReductions: hasProgramDensity
      ? view.getUint32(340, true)
      : 0,
    programPointerLiveVisible: hasProgramPointer
      ? view.getUint32(344, true)
      : 0,
    imageUploads: view.getUint32(144, true),
    blankVisibleTiles: view.getUint32(148, true),
    blitStretchMilli: view.getUint32(152, true),
    snapshotVariantCount: hasSnapshotDiag ? view.getUint32(156, true) : 0,
    effectNodeCount: hasSnapshotDiag ? view.getUint32(160, true) : 0,
    tilesBlitted: hasGhostDiag ? view.getUint32(164, true) : 0,
    staleTilesBlitted: hasGhostDiag ? view.getUint32(168, true) : 0,
    ghostsPruned: hasGhostDiag ? view.getUint32(172, true) : 0,
    bakeScaleMilli: hasGhostDiag ? view.getUint32(176, true) : 0,
    liveScaleMilli: hasGhostDiag ? view.getUint32(180, true) : 0,
    staleContentTiles: hasContentDiag ? view.getUint32(184, true) : 0,
    visibleCachedTiles: hasContentDiag ? view.getUint32(188, true) : 0,
    phantomPixels: hasPhantomDiag ? view.getUint32(192, true) : 0,
    phantomChecked: hasPhantomDiag ? view.getUint32(196, true) : 0,
    phantomUs: hasPhantomUs ? view.getUint32(200, true) : 0,
    paint: hasPaint ? readPaintBreakdown(view) : { ...PAINT_BREAKDOWN_ZERO },
    textNodesScanned: hasTextInstr ? view.getUint32(284, true) : 0,
    textNodesLaidOut: hasTextInstr ? view.getUint32(288, true) : 0,
    retainedTiles: hasRetain ? view.getUint32(292, true) : 0,
    vramRetainedEst: buf.byteLength >= 304 ? view.getFloat64(296, true) : null,
  };
}

/**
 * Read the 20-u32 paint-breakdown block (offset 208) into a {@link PaintBreakdown}.
 * Order MUST match the Rust packing used by `wasm_api::frame::read_frame_metrics` — 11
 * per-kind counts, then 9 per-op counts. Only called when the buffer carries the
 * block (`buf.byteLength >= FRAME_METRICS_BYTES`).
 */
function readPaintBreakdown(view: DataView): PaintBreakdown {
  let o = FRAME_METRICS_PHANTOM_US_BYTES; // 204 — first paint counter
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
