use super::tile_space::visible_interest_rects;
use super::RenderState;
use crate::budget::VramBudget;
use crate::render::eviction::EvictionReport;
use skia_safe::{AlphaType, ColorType, ImageInfo};

/// Fixed serialized size of the frame-metrics read-back buffer — the byte
/// offsets are enumerated field-by-field in the layout table in
/// `wasm_api::read_frame_metrics` (u32 = 4, f64 = 8; the table is renumbered
/// whenever a field is added or removed, and the TS parser reads the SAME
/// sequence in `FrameMetricsSnapshot.ts`, co-deployed).
///
/// NOT VERSIONED: this read-back is a fixed-size layout with no magic/version
/// byte (unlike the scene delta). The drift guard is the byte-length check on
/// both sides — the TS parser throws on a buffer shorter than this, and the
/// round-trip test pins the layout. Fields are ADDED at the END; existing
/// offsets never move.
pub const FRAME_METRICS_BYTES: usize = 348;

/// Serialize a frame's `FrameMetrics` + a `VramReport` into the fixed
/// wire layout (little-endian; field order + widths are LOAD-BEARING — the TS
/// parser mirrors them EXACTLY). PURE: values in, bytes out — the caller owns
/// the reads (`crate::metrics::frame_metrics()` + `state.vram_report()`) and the
/// return buffer, so the same packer serves the wasm read-back and the native
/// driver. Counts are `u32`; byte figures (which can run to hundreds of MiB) are
/// `f64` so they never truncate.
pub fn pack_frame_metrics(
    m: &crate::metrics::FrameMetrics,
    v: &crate::metrics::VramReport,
    out: &mut [u8; FRAME_METRICS_BYTES],
) {
    // Cursor-advancing writers over `out`. Plain `fn`s (not closures) so the
    // borrow of `o` ends at each call — no `drop(closure)` release dance.
    fn put_u32(out: &mut [u8; FRAME_METRICS_BYTES], o: &mut usize, val: u32) {
        out[*o..*o + 4].copy_from_slice(&val.to_le_bytes());
        *o += 4;
    }
    fn put_f64(out: &mut [u8; FRAME_METRICS_BYTES], o: &mut usize, val: f64) {
        out[*o..*o + 8].copy_from_slice(&val.to_le_bytes());
        *o += 8;
    }

    let o = &mut 0usize;
    put_u32(out, o, m.frame_type as u32);
    put_u32(out, o, m.tiles_painted);
    put_u32(out, o, m.tiles_pending_remaining);
    put_u32(out, o, m.cache_hits);
    put_u32(out, o, m.cache_misses);
    put_u32(out, o, m.tiles_rerastered);
    put_u32(out, o, m.evictions);
    put_u32(out, o, m.save_layers);
    put_u32(out, o, m.effect_rebakes);
    put_u32(out, o, m.instance_rebakes);
    put_u32(out, o, m.paint_walk_nodes);
    put_u32(out, o, m.reindex_active as u32);
    put_u32(out, o, m.image_decodes);
    put_u32(out, o, m.delta_apply_us);
    put_u32(out, o, v.resource_count as u32);

    put_f64(out, o, v.resource_bytes as f64);
    put_f64(out, o, v.purgeable_bytes as f64);
    put_f64(out, o, v.tile_est as f64);
    put_f64(out, o, v.instance_est as f64);
    put_f64(out, o, v.image_est as f64);
    put_f64(out, o, v.text_atlas_residual as f64);

    // PER-PASS FRAME TIMING (dev-tools profiler), appended AFTER the VRAM block so
    // every pre-existing offset stays put. All u32 µs.
    put_u32(out, o, m.reindex_us);
    put_u32(out, o, m.decode_us);
    put_u32(out, o, m.instance_snapshot_us);
    put_u32(out, o, m.text_layout_us);
    put_u32(out, o, m.tile_paint_us);
    put_u32(out, o, m.blit_visible_us);
    put_u32(out, o, m.blit_chrome_us);
    put_u32(out, o, m.flush_submit_us);
    put_u32(out, o, m.total_frame_us);
    // 8e.2: image GPU (re)uploads this frame, appended at the very END.
    put_u32(out, o, m.image_uploads);
    // Blank visible tiles (no cached texture at schedule time) — appended at END.
    put_u32(out, o, m.blank_visible_tiles);
    // Blit stretch × 1000 (blur proxy) — appended at END. 1000 = sharp.
    put_u32(out, o, m.blit_stretch_milli);
    // SNAPSHOT-POOL DIAGNOSTICS: variant snapshots + effect-node candidates.
    put_u32(out, o, v.snapshot_variant_count as u32);
    put_u32(out, o, v.effect_node_count as u32);
    // GHOST / STALE-TILE DETECTION (bake_scale-mismatch bug), appended at END.
    put_u32(out, o, m.tiles_blitted);
    put_u32(out, o, m.stale_tiles_blitted);
    put_u32(out, o, m.ghosts_pruned);
    put_u32(out, o, m.bake_scale_milli);
    put_u32(out, o, m.live_scale_milli);
    // CONTENT-STALENESS DETECTION (drag-trail / "ślad" bug), appended at END.
    put_u32(out, o, m.stale_content_tiles);
    put_u32(out, o, m.visible_cached_tiles);
    // PHANTOM-PIXEL DETECTION (general correctness probe), appended at END.
    put_u32(out, o, m.phantom_pixels);
    put_u32(out, o, m.phantom_checked);
    put_u32(out, o, m.phantom_us);
    // PAINT BREAKDOWN (per-kind + per-op draw tally), appended at END. 11 per-kind
    // shape counts, then 9 per-op draw counts. From `m.paint`.
    let pb = &m.paint;
    put_u32(out, o, pb.rect);
    put_u32(out, o, pb.frame);
    put_u32(out, o, pb.ellipse);
    put_u32(out, o, pb.line);
    put_u32(out, o, pb.arrow);
    put_u32(out, o, pb.path);
    put_u32(out, o, pb.slice);
    put_u32(out, o, pb.section);
    put_u32(out, o, pb.image);
    put_u32(out, o, pb.instance);
    put_u32(out, o, pb.text);
    put_u32(out, o, pb.solid_fills);
    put_u32(out, o, pb.gradient_fills);
    put_u32(out, o, pb.strokes);
    put_u32(out, o, pb.glyph_runs);
    put_u32(out, o, pb.image_draws);
    put_u32(out, o, pb.clips);
    put_u32(out, o, pb.drop_shadows);
    put_u32(out, o, pb.inner_shadows);
    put_u32(out, o, pb.blur_layers);
    // TEXT PRE-PASS INSTRUMENTATION (layout-cull investigation), appended at END.
    put_u32(out, o, m.text_nodes_scanned);
    put_u32(out, o, m.text_nodes_laid_out);
    // RETAIN INSTRUMENTATION (coverage-aware retain), appended at END.
    put_u32(out, o, m.retained_tiles);
    // RETAINED-GENERATION VRAM ATTRIBUTION (FIX #18), appended at END. From `v`.
    put_f64(out, o, v.retained_est as f64);
    // FRAME-TIMING RESIDUAL CLOSURE, appended at END. The five passes the
    // renderer audit flagged as untimed, then the leftover made explicit.
    put_u32(out, o, m.override_text_us);
    put_u32(out, o, m.asset_upgrade_us);
    put_u32(out, o, m.eviction_us);
    put_u32(out, o, m.housekeeping_us);
    put_u32(out, o, m.staleness_us);
    put_u32(out, o, m.unattributed_frame_us);
    // AGENT-WRITTEN PROGRAMS, appended at END.
    put_u32(out, o, m.program_live_visible);
    put_u32(out, o, m.program_compiles);
    put_u32(out, o, m.program_effect_bakes);
    put_u32(out, o, m.program_effect_density_reductions);
    put_u32(out, o, m.program_pointer_live_visible);
    debug_assert_eq!(*o, FRAME_METRICS_BYTES);
}

impl RenderState {
    /// EYEDROPPER PIXEL READ-BACK (9b.7). Read a `w × h` rect of the on-screen
    /// surface at device-pixel origin `(x, y)` as tightly-packed UNPREMULTIPLIED
    /// RGBA8888 (`w * h * 4` bytes, row-major, top-left first). The only
    /// renderer→TS pixel channel besides the text-layout snapshots — after the
    /// eyedropper reads from this rendered surface.
    ///
    /// TOP-LEFT SCREEN SPACE. `SkSurface::read_pixels` returns logical (top-left)
    /// pixels regardless of the backing surface origin — Skia internally flips for
    /// a BottomLeft GL surface (the web Ganesh-GL framebuffer). So `(x, y)` is the
    /// SAME top-left screen coordinate on native Metal (TopLeft) and web WebGL
    /// (BottomLeft); the caller does NOT apply a manual Y-flip. The 1×1 read is the
    /// common case (single pixel under the cursor); a small `w × h` supports an
    /// averaged/zoom loupe.
    ///
    /// The read assumes the LAST `render` was `flush_and_submit`-ed (it is — every
    /// frame ends that way). A read whose rect falls outside the surface, has a
    /// non-positive size, or whose GPU read-back fails returns an empty vec (the
    /// TS binding decodes that as "no color").
    pub fn sample_pixels(&mut self, x: i32, y: i32, w: i32, h: i32) -> Vec<u8> {
        if w <= 0 || h <= 0 {
            return Vec::new();
        }
        let sw = self.screen.width();
        let sh = self.screen.height();
        // Bounds-guard: the rect must lie fully inside the surface. `read_pixels`
        // would otherwise leave out-of-bounds destination pixels untouched (a
        // partial read), which the fixed-length contract can't express.
        if x < 0 || y < 0 || x + w > sw || y + h > sh {
            return Vec::new();
        }
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let row_bytes = (w as usize) * 4;
        let mut pixels = vec![0u8; row_bytes * (h as usize)];
        let ok = self
            .screen
            .read_pixels(&info, &mut pixels, row_bytes, (x, y));
        if ok {
            pixels
        } else {
            Vec::new()
        }
    }

    /// The VRAM budget this state was constructed with (phase 8b.1). The
    /// budget-GATE asserts `vram_report().resource_bytes ≤ budget().cap_bytes()`.
    pub fn budget(&self) -> VramBudget {
        self.budget
    }

    /// Experimental runtime control. Does not clear canonical scene/resource
    /// sources or synchronously drain the GPU. Normal rendering owns eviction.
    #[cfg(feature = "test-seams")]
    pub(crate) fn set_memory_experiment_budget(&mut self, budget: VramBudget) {
        self.set_resource_budget(budget);
    }

    /// The per-pool cross-pool eviction report from the MOST RECENT frame
    /// (phase 8b.2). Pure observability — the forced-eviction test reads it to
    /// assert the priority ORDER held (cold instances/images shed before any
    /// visible tile). All-zero on a frame that stayed under the soft target.
    pub fn last_eviction_report(&self) -> EvictionReport {
        self.last_eviction
    }

    /// TEST PROBE (phase 8b.2): the number of cached tiles currently inside the
    /// CURRENT viewport's visible range — used to assert visible tiles are NOT
    /// evicted by the cross-pool policy (they're excluded from the cold set).
    pub fn visible_cached_tile_count(&self) -> usize {
        // BAKE space — `bake_factors` keys are bake-space tile coordinates.
        let (visible, _) = visible_interest_rects(&self.bake_viewport());
        self.bake_factors
            .keys()
            .filter(|t| visible.contains(**t))
            .count()
    }

    /// TEST PROBE (phase 8b.2): one device pixel `(x, y)` off the on-screen
    /// surface as unpremultiplied RGBA8, for the visible-not-evicted correctness
    /// check (a visible node still paints correctly after eviction). Flushes the
    /// GPU context first and reads back through it, so the Metal-texture-backed
    /// screen surface resolves (a bare `image_snapshot().read_pixels` can fail on
    /// a GPU image without the context). Returns `[0; 4]` if the read fails.
    pub fn screen_pixel(&mut self, x: i32, y: i32) -> [u8; 4] {
        let _ = self.ctx.flush_and_submit();
        let info = ImageInfo::new((1, 1), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let mut px = [0u8; 4];
        let ok = self.screen.read_pixels(&info, &mut px, 4, (x, y));
        if ok {
            px
        } else {
            [0, 0, 0, 0]
        }
    }

    /// Build a full `VramReport` (phase 8a.2): the GROUND-TRUTH Skia
    /// resource-cache numbers (`read_vram(&self.ctx)` — count + bytes +
    /// purgeable) plus a per-pool ATTRIBUTED estimate from this state's own
    /// pools. Read by the native bench once per frame after `render`.
    ///
    /// The attributed split is diagnostic — the GATE caps on `resource_bytes`.
    /// The tile pool counts resident texture bytes; the instance + image pools
    /// are size-derived estimates; `text_atlas_residual` is the leftover.
    pub fn vram_report(&self) -> crate::metrics::VramReport {
        let (resource_count, resource_bytes, purgeable_bytes) =
            crate::metrics::read_vram(&self.ctx);

        // TILE: exact — a resident texture costs TILE_BYTES; known-empty slots cost no GPU bytes.
        let tile_est = self.textures.byte_usage();

        // INSTANCE (8d.3): the variant snapshots now live in the unified
        // SnapshotPool — their attributed share is the pool's `Variant`-keyed
        // bytes (recorded EXACTLY at bake, no re-derivation). Split out here so
        // `snapshot_est` below (the effect-leaf share) doesn't double-count it.
        let instance_est: usize = self.snapshot_pool.variant_byte_usage();

        // IMAGE: Σ GPU-texture dims × 4, plus the 1/3 mip-chain overhead ONLY for a
        // MIPMAPPED texture (8e.1 gated mipmaps — an at/above-native asset uploads
        // plain, so it carries NO mip chain and pays no +1/3). Only the RESIDENT
        // `gpu_texture` occupies VRAM; an undecoded `bytes`-only entry — or one whose
        // texture 8b.2 evicted (keeping only the CPU `cpu_source`) — is host memory.
        let image_est: usize = self
            .assets
            .values()
            .map(|e| {
                let detail = e.detail.as_ref().map_or(0, |d| d.bytes());
                let whole = e.gpu_texture.as_ref().map_or(0, |img| {
                    let px = (img.width() as usize) * (img.height() as usize) * 4;
                    if e.mipmapped {
                        px + px / 3
                    } else {
                        px
                    }
                });
                whole + detail
            })
            .sum();

        // RETAINED PREVIOUS-GENERATION snapshots (FIX #18): the zoom-settle
        // anti-blank under-layer's attributed share. Σ w × h × 4 per retained
        // snapshot — an UPPER bound (a snapshot whose live surface wasn't
        // rewritten yet still shares the texture via copy-on-write). Previously
        // these bytes landed in `text_atlas_residual`, hiding a transient pinned
        // spike of up to the whole visible set in the exact frame the cross-pool
        // eviction decides on. Zero at rest (the coverage-drain empties the map).
        let retained_est: usize = self
            .retained_prev
            .entries()
            .filter_map(|(_, _, image)| image.as_ref())
            .map(|image| (image.width() as usize) * (image.height() as usize) * 4)
            .sum();

        // TEXT-ATLAS RESIDUAL (diagnostic): whatever Skia holds beyond the known
        // pools — Skia text resources and internal buffers. Saturating sub
        // clamps at 0 when the known-pool estimate exceeds Skia's packed bytes.
        // PROGRAM EFFECTS: pre-pass content bakes (pool) + on-demand occurrence
        // bakes. Their GPU surfaces are Skia-budgeted, so they are inside
        // `resource_bytes` — the number eviction decides on — already.
        let program_effect_est = self.snapshot_pool.program_effect_byte_usage()
            + self.program_effect_occurrences.borrow().byte_usage();
        // PROGRAM STATES: two budgeted GPU buffers per held state.
        let program_state_est = self.programs.state_bytes();
        let text_atlas_residual = resource_bytes.saturating_sub(
            tile_est
                + instance_est
                + image_est
                + retained_est
                + program_effect_est
                + program_state_est,
        );

        crate::metrics::VramReport {
            resource_count,
            resource_bytes,
            purgeable_bytes,
            tile_est,
            instance_est,
            image_est,
            retained_est,
            program_effect_est,
            program_state_est,
            text_atlas_residual,
            snapshot_variant_count: self.snapshot_pool.variant_count(),
            effect_node_count: self.pool.effect_node_count(),
        }
    }

    /// TEST-ONLY: the LAST `render()` frame's fast-mode (`interacting`) decision
    /// (B1). `true` ⇒ that frame skipped shadows/blur/AA (fast-mode engaged); `false`
    /// ⇒ full fidelity. Used by the fast-mode engage-gating test to assert the
    /// magnitude + sustain logic directly, without depending on tile-cache raster
    /// timing (`save_layers` is only nonzero on frames that actually re-rasterize).
    /// Not part of the FFI surface — a native test helper, like `vram_report`.
    pub fn fast_mode_active_for_test(&self) -> bool {
        self.last_interacting_for_test
    }

    /// TEST-ONLY: content hashes recomputed (memo misses) in the last frame's
    /// staleness scan — the BLOK 3.3 gate observable. Not part of the FFI
    /// surface — a native test helper, like `vram_report`.
    pub fn content_hash_recomputes_for_test(&self) -> u32 {
        self.content_hash_recomputes_last
    }

    /// TEST-ONLY: read back the on-screen surface's pixels as tightly-packed
    /// unpremultiplied RGBA8888 (`surface_w × surface_h × 4` bytes). Used by the
    /// 8f.1 warm-up isolation test to prove the warm-up scratch never leaks onto
    /// the real frame. Reads the GPU-backed surface via `read_pixels` through the
    /// context. Returns an empty vec if the read-back fails (degenerate surface).
    /// Not part of the FFI surface — a native test helper, like `vram_report`.
    pub fn read_screen_rgba_for_test(&mut self) -> Vec<u8> {
        let w = self.screen.width();
        let h = self.screen.height();
        let info = ImageInfo::new((w, h), ColorType::RGBA8888, AlphaType::Unpremul, None);
        let row_bytes = (w as usize) * 4;
        let mut pixels = vec![0u8; row_bytes * (h as usize)];
        let ok = self
            .screen
            .read_pixels(&info, &mut pixels, row_bytes, (0, 0));
        if ok {
            pixels
        } else {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{pack_frame_metrics, FRAME_METRICS_BYTES};
    use crate::metrics::{FrameMetrics, VramReport};

    /// Pin the wire layout at representative offsets across the buffer.
    /// The TS parser (`FrameMetricsSnapshot.ts`) reads the SAME sequence, so the
    /// offsets here are the shipped contract — if this test disagrees with the
    /// packing code, the TEST is wrong (the code is the wire format).
    #[test]
    fn pack_frame_metrics_round_trips_known_fields() {
        // A byte figure large enough to prove the f64 widening never truncates.
        let big_bytes: usize = 0x0102030405;

        let m = FrameMetrics {
            frame_type: 1,        // off 0  (first u32)
            tiles_painted: 42,    // off 4
            image_decodes: 7,     // off 48
            tile_paint_us: 1234,  // off 124 (mid-buffer u32)
            total_frame_us: 9999, // off 140
            // The residual-closure block, appended after the final f64.
            override_text_us: 11,                 // off 304
            asset_upgrade_us: 22,                 // off 308
            eviction_us: 33,                      // off 312
            housekeeping_us: 44,                  // off 316
            staleness_us: 55,                     // off 320
            unattributed_frame_us: 66,            // off 324
            program_live_visible: 3,              // off 328
            program_compiles: 4,                  // off 332
            program_effect_bakes: 5,              // off 336
            program_effect_density_reductions: 6, // off 340
            program_pointer_live_visible: 7,      // off 344
            ..Default::default()
        };
        let v = VramReport {
            resource_bytes: big_bytes, // off 60  (mid-buffer f64, the GATE number)
            retained_est: big_bytes,   // off 296 (last field, f64)
            program_effect_est: 0,
            ..Default::default()
        };

        let mut out = [0u8; FRAME_METRICS_BYTES];
        pack_frame_metrics(&m, &v, &mut out);

        // Against the constant, not a copy of it: the buffer IS whatever the
        // writer packs, so a layout change has exactly one number to update.
        assert_eq!(out.len(), FRAME_METRICS_BYTES);

        let u32_at = |off: usize| u32::from_le_bytes(out[off..off + 4].try_into().unwrap());
        let f64_at = |off: usize| f64::from_le_bytes(out[off..off + 8].try_into().unwrap());

        assert_eq!(u32_at(0), 1, "frame_type @0");
        assert_eq!(u32_at(4), 42, "tiles_painted @4");
        assert_eq!(u32_at(48), 7, "image_decodes @48");
        assert_eq!(f64_at(60), big_bytes as f64, "vram_resource_bytes @60");
        assert_eq!(u32_at(124), 1234, "tile_paint_us @124");
        assert_eq!(u32_at(140), 9999, "total_frame_us @140");
        assert_eq!(f64_at(296), big_bytes as f64, "vram_retained_est @296");
        assert_eq!(u32_at(304), 11, "override_text_us @304");
        assert_eq!(u32_at(308), 22, "asset_upgrade_us @308");
        assert_eq!(u32_at(312), 33, "eviction_us @312");
        assert_eq!(u32_at(316), 44, "housekeeping_us @316");
        assert_eq!(u32_at(320), 55, "staleness_us @320");
        assert_eq!(u32_at(324), 66, "unattributed_frame_us @324");
        assert_eq!(u32_at(328), 3, "program_live_visible @328");
        assert_eq!(u32_at(332), 4, "program_compiles @332");
        assert_eq!(u32_at(336), 5, "program_effect_bakes @336");
        assert_eq!(u32_at(340), 6, "program_effect_density_reductions @340");
        assert_eq!(u32_at(344), 7, "program_pointer_live_visible @344");
    }
}
