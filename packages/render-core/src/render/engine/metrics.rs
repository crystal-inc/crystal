use skia_safe::{AlphaType, ColorType, ImageInfo};
use crate::budget::VramBudget;
use crate::render::eviction::EvictionReport;
use super::RenderState;
use super::tile_space::visible_interest_rects;

impl RenderState {
    /// EYEDROPPER PIXEL READ-BACK (9b.7). Read a `w × h` rect of the on-screen
    /// surface at device-pixel origin `(x, y)` as tightly-packed UNPREMULTIPLIED
    /// RGBA8888 (`w * h * 4` bytes, row-major, top-left first). The only
    /// renderer→TS pixel channel besides the text-layout snapshots — after the
    /// flip the eyedropper picks a color from THIS, not the (no-longer-painting)
    /// PixiJS canvas.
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
        let ok = self.screen.read_pixels(&info, &mut pixels, row_bytes, (x, y));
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
        self.ctx.flush_and_submit();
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
    /// The tile pool is EXACT (`len × TILE_BYTES`); the instance + image pools
    /// are size-derived estimates; `text_atlas_residual` is the leftover.
    pub fn vram_report(&self) -> crate::metrics::VramReport {
        let (resource_count, resource_bytes, purgeable_bytes) =
            crate::metrics::read_vram(&self.ctx);

        // TILE: exact — every cached slot is a 512² RGBA8 (TILE_BYTES) texture.
        let tile_est = self.textures.len() * crate::tiles::pool::TILE_BYTES;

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
            .filter_map(|e| e.gpu_texture.as_ref().map(|img| (img, e.mipmapped)))
            .map(|(img, mipmapped)| {
                let px = (img.width() as usize) * (img.height() as usize) * 4;
                if mipmapped {
                    px + px / 3
                } else {
                    px
                }
            })
            .sum();

        // SNAPSHOT (8d.1): the unified SnapshotPool's EFFECT-LEAF share only — the
        // total `byte_usage()` minus the variant share attributed to `instance_est`
        // above, so the two pool consumers don't double-count under `resource_bytes`.
        let snapshot_est = self
            .snapshot_pool
            .byte_usage()
            .saturating_sub(instance_est);

        // RETAINED PREVIOUS-GENERATION snapshots (FIX #18): the zoom-settle
        // anti-blank under-layer's attributed share. Σ w × h × 4 per retained
        // snapshot — an UPPER bound (a snapshot whose live surface wasn't
        // rewritten yet still shares the texture via copy-on-write). Previously
        // these bytes landed in `text_atlas_residual`, hiding a transient pinned
        // spike of up to the whole visible set in the exact frame the cross-pool
        // eviction decides on. Zero at rest (the coverage-drain empties the map).
        let retained_est: usize = self
            .retained_prev
            .values()
            .map(|rt| (rt.image.width() as usize) * (rt.image.height() as usize) * 4)
            .sum();

        // TEXT-ATLAS RESIDUAL (diagnostic): whatever Skia holds beyond the known
        // pools — text MSDF/SkParagraph atlases + Skia internals. Saturating sub
        // clamps at 0 when the known-pool estimate exceeds Skia's packed bytes.
        let text_atlas_residual = resource_bytes
            .saturating_sub(tile_est + instance_est + image_est + snapshot_est + retained_est);

        crate::metrics::VramReport {
            resource_count,
            resource_bytes,
            purgeable_bytes,
            tile_est,
            instance_est,
            image_est,
            snapshot_est,
            retained_est,
            text_atlas_residual,
            snapshot_leaf_count: self.snapshot_pool.effect_leaf_count(),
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

    /// TEST-ONLY: read back the on-screen surface's pixels as tightly-packed
    /// unpremultiplied RGBA8888 (`surface_w × surface_h × 4` bytes). Used by the
    /// 8f.1 warm-up isolation test to prove the warm-up scratch never leaks onto
    /// the real frame. Reads the GPU-backed surface via `read_pixels` through the
    /// context. Returns an empty vec if the read-back fails (degenerate surface).
    /// Not part of the FFI surface — a native test helper, like `vram_report`.
    pub fn read_screen_rgba_for_test(&mut self) -> Vec<u8> {
        let w = self.screen.width();
        let h = self.screen.height();
        let info = ImageInfo::new(
            (w, h),
            ColorType::RGBA8888,
            AlphaType::Unpremul,
            None,
        );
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
