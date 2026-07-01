use skia_safe::{gpu, Surface};
use crate::render::background::{BackgroundPattern, BackgroundState};
use crate::scene::chrome_state::{ChromeState, decode_chrome};
use super::RenderState;
use super::tile_space::{viewport_center_tile, zoom_step};
use super::tiles::update_subtree_tiles;

/// INTERACTION FAST-MODE viewport ENGAGE threshold — pan magnitude (B1 flicker
/// fix). A `set_viewport` whose pan delta this frame is below this many DEVICE
/// pixels does NOT count as significant viewport motion (so it can't engage
/// fast-mode). Pan is stored in WORLD units, so the per-frame device-px delta is
/// `world_delta · scale · dpr` (the `viewport.factor()`). Tuned so a small nudge
/// (a 1–2 px scroll, a stray trackpad twitch) keeps effects drawing, while a real
/// continuous pan sweep (tens of device px per frame at 60 Hz) crosses it easily.
const FAST_MODE_PAN_DEVICE_PX: f32 = 6.0;


/// INTERACTION FAST-MODE viewport ENGAGE threshold — zoom magnitude (B1 flicker
/// fix). A `set_viewport` whose per-frame zoom log-ratio (`(scale/prev).ln().abs()`)
/// is below this does NOT count as significant viewport motion. Scale-invariant
/// (the log ratio means the same fractional step counts at any zoom level). Set
/// well ABOVE `SCALE_STABLE_EPS` (0.5%, the settle-detect epsilon) so a hair of
/// zoom — the slightest scroll-wheel tick — keeps effects drawing; a real zoom
/// sweep moves the scale several percent per frame and crosses it at once.
const FAST_MODE_ZOOM_RATIO: f32 = 0.03;


impl RenderState {
    /// Recreate the ON-SCREEN surface at a new framebuffer size, reusing the live
    /// GPU `DirectContext` + every offscreen pool (tiles / snapshots / fonts /
    /// assets live in the same context but are independent of the screen target,
    /// so they survive untouched — no re-decode, no re-bake, no cache flush).
    ///
    /// WHY THIS EXISTS. `set_viewport` updates `surface_w/h` for the CULL math, but
    /// the Skia `Surface` wraps a `BackendRenderTarget` baked at a FIXED size at
    /// init. When the canvas backing store resizes, that target is stale, so Skia
    /// keeps drawing into the old-sized region (content stops tracking the canvas —
    /// "canvas nie zmienia wielkości po resize"). The only other re-wrap paths
    /// (`init_gl` / `reinit_gl`) drop the WHOLE `RenderState`; this swaps ONLY the
    /// screen so a resize is cheap and cache-preserving.
    ///
    /// `build` is the platform-specific surface factory (the GL re-wrap lives in
    /// the emscripten `wasm_api` layer, so this method stays target-agnostic — the
    /// native bench can resize with a Metal/offscreen factory the same way). On a
    /// failed wrap the old surface is KEPT and `false` is returned. The next
    /// `render` recomposites the cached tiles onto the fresh (blank) surface via
    /// `blit_visible` (which runs every frame), and the larger viewport's
    /// newly-revealed tiles schedule through the normal visible-range path — so the
    /// caller only needs to mark a frame dirty, not invalidate any tile.
    pub fn resize_screen(
        &mut self,
        width: f32,
        height: f32,
        build: impl FnOnce(&mut gpu::DirectContext) -> Option<Surface>,
    ) -> bool {
        let Some(screen) = build(&mut self.ctx) else {
            return false;
        };
        self.screen = screen;
        self.viewport.surface_w = width;
        self.viewport.surface_h = height;
        true
    }

    /// Update the viewport (pan/zoom/dpr/surface-size).
    ///
    /// DEBOUNCE MODEL. This NO LONGER reindexes on a zoom-band crossing. During an
    /// active zoom (scale moving frame-to-frame) a band crossing would mean O(N)
    /// grid rebuilds every band — for a 50k-shape scene that is a ~34 ms spike per
    /// crossing, and a continuous sweep crosses ~9–10 bands. Instead the grid is
    /// LEFT at `baked_step` and the stale-scale blit (in `render`) stretches the
    /// cached tiles to the continuous scale (blurry-but-fast). The actual re-tiling
    /// at the new resolution is DEFERRED to gesture-settle, where `render` performs
    /// it exactly ONCE (see the debounced reindex at the top of `render`).
    ///
    /// This call therefore only: updates the viewport, moves the pool eviction
    /// center, and advances the scale-stability counter. When the scale stops
    /// moving for `SETTLE_FRAMES` consecutive calls the gesture is considered
    /// settled and the next `render` sharpens the view.
    pub fn set_viewport(&mut self, x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) {
        // INTERACTION FAST-MODE (B1, flicker fix): latch viewport motion ONLY when
        // it is SIGNIFICANT this frame — a large enough pan or zoom that the user is
        // plainly sweeping the view, not a 1px nudge / a hair of scroll. A tiny
        // movement must NOT drop effects (that was the 64 `saveLayers` flips). The
        // latch is read by `render`, which additionally requires the motion to be
        // SUSTAINED for a couple of frames before engaging (hysteresis) — so even a
        // single significant-but-brief frame doesn't flip. Pan is stored in WORLD
        // units, so the device-px delta is `world_delta · factor` (scale·dpr); a
        // mid-zoom factor is fine here since the threshold is generous.
        let factor = (scale * dpr).max(f32::EPSILON);
        let pan_device_dx = (x - self.viewport.tx).abs() * factor;
        let pan_device_dy = (y - self.viewport.ty).abs() * factor;
        let pan_significant =
            pan_device_dx >= FAST_MODE_PAN_DEVICE_PX || pan_device_dy >= FAST_MODE_PAN_DEVICE_PX;
        let zoom_significant = if self.viewport.scale > 0.0 && scale > 0.0 {
            (scale / self.viewport.scale).ln().abs() >= FAST_MODE_ZOOM_RATIO
        } else {
            (scale - self.viewport.scale).abs() >= FAST_MODE_ZOOM_RATIO
        };
        if pan_significant || zoom_significant {
            self.fast_viewport_motion_this_frame = true;
        }

        self.viewport.tx = x;
        self.viewport.ty = y;
        self.viewport.scale = scale;
        self.viewport.surface_w = w;
        self.viewport.surface_h = h;
        self.viewport.dpr = dpr;
        // Live band of the current scale — read (debounced) by `render`.
        self.zoom_step = zoom_step(scale);

        // Keep the texture pool's eviction origin at the viewport center tile
        // so a pan sheds the now-farthest tiles. Computed in BAKE space (the tile
        // coordinates the pool actually keys on), not the live continuous scale —
        // otherwise a zoom would mis-locate the center and shed on-screen tiles.
        let center = viewport_center_tile(&self.bake_viewport());
        self.textures.set_viewport_center(center);

        // The zoom-settle counter is RENDER-driven (`render_settle_frames`, updated in
        // `render`), NOT tracked here: a `set_viewport`-driven counter froze the moment
        // a zoom gesture's events stopped. So `set_viewport` no longer touches settle
        // state — it just records the live scale + bake anchor above.

        // NOTE: neither a within-band pan NOR a mid-sweep zoom clears
        // `self.pending`. Tiles are pan-invariant, and a zoom is now handled by
        // the stretch-blit while the grid stays at `baked_step`, so a Partial
        // continuation (which is indexed against `baked_step`) stays valid. The
        // ONLY thing that invalidates `pending` is the settle reindex itself,
        // which clears it where it rebuilds the grid (in `render`).
    }

    /// PRODUCTION chrome channel (7a.2): decode a per-frame chrome buffer and store
    /// it on `self.chrome` for the 7a.3 chrome pass to draw. The buffer is the
    /// dedicated chrome wire (NOT a scene delta), so this performs NO tile re-bake
    /// and NO dirtying — chrome is composited as a screen-space pass every frame,
    /// never baked into content tiles.
    ///
    /// PUSH POLICY:
    ///   * empty push (`buf` empty) → CLEAR chrome to default (nothing to draw).
    ///     The encoder sends this to dismiss all chrome at once.
    ///   * malformed non-empty push (decode fails) → KEEP the previous chrome and
    ///     ignore the buffer, so a single garbage push can't nuke valid chrome.
    pub fn set_chrome(&mut self, buf: &[u8]) {
        if buf.is_empty() {
            // Empty push = clear chrome.
            self.chrome = ChromeState::default();
            return;
        }
        // Malformed push: keep the previous chrome (don't clear).
        if let Ok(chrome) = decode_chrome(buf) {
            self.chrome = chrome;
        }
    }

    /// PRODUCTION canvas-background channel (9b.5): set the document's canvas
    /// background — the page color + the dot/grid color (both 24-bit `0xRRGGBB`,
    /// the engine's `cssToPixi` output) + the pattern byte (0 = dots, 1 = plain).
    /// Stored only — NO tile re-bake, NO dirtying: the background is a screen-space
    /// pass repainted every frame inside `blit_visible`. TS pushes this when
    /// `getCanvasBackground()` / the theme dot color changes (it's cheap + idle so
    /// re-pushing the same value is harmless).
    pub fn set_background(&mut self, bg_color: u32, dot_color: u32, pattern: u8) {
        self.background = BackgroundState {
            bg_color,
            dot_color,
            pattern: BackgroundPattern::from_wire(pattern),
        };
    }

    /// Set a translation overlay on a shape (presence drag, no graph delta). The
    /// dragged shape's subtree is re-indexed so the dirty footprint follows the
    /// drag — old tiles vacated, new tiles dirtied, children carried along (the
    /// paint walk inherits the overlay the same way).
    pub fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) {
        // FAST-MODE (B1): a presence overlay = an in-flight drag gesture. Latch the
        // PRESENCE channel so this frame engages fast-mode IMMEDIATELY (no
        // magnitude / sustain gate — a transform is unambiguous intent) and the
        // re-rastered tiles paint shadow/blur/AA-free.
        self.fast_presence_this_frame = true;
        self.modifiers.set_modifier(id, tx, ty);
        update_subtree_tiles(self, id);
    }

    /// Set a full-box override on a shape (resize / rotate / scale gesture in
    /// flight, no graph delta): replaces the committed x/y/w/h/rotation while the
    /// gesture runs; a translation overlay still adds on top. The subtree is
    /// re-indexed so the dirty-tile footprint follows the live box.
    pub fn set_modifier_box(&mut self, id: u32, x: f32, y: f32, w: f32, h: f32, rotation: f32) {
        // FAST-MODE (B1): a resize/rotate/scale gesture in flight — latch the
        // presence channel (immediate engage, see `set_modifier`).
        self.fast_presence_this_frame = true;
        self.modifiers.set_box(id, x, y, w, h, rotation);
        update_subtree_tiles(self, id);
    }

    /// Set a corner-radius override on a shape (corner-radius gesture in flight,
    /// no graph delta). Corner order `[tl, tr, br, bl]` (engine model). Radii
    /// don't change the shape's AABB, but the body re-rasterizes — re-index so
    /// the shape's current tiles are dirtied.
    pub fn set_modifier_corner(&mut self, id: u32, radii: [f32; 4]) {
        // FAST-MODE (B1): a corner-radius gesture in flight — latch the presence
        // channel (immediate engage, see `set_modifier`).
        self.fast_presence_this_frame = true;
        self.modifiers.set_corner(id, radii);
        update_subtree_tiles(self, id);
    }

    /// EXPLICIT fast-mode override from the TS shell (B1). The core's internal
    /// motion detector (pan / zoom / presence) self-drives fast-mode by default;
    /// this lets the shell instead pin it directly off its own gesture lifecycle —
    /// `set_fast_mode(true)` on pointerdown of a pan/zoom/drag, `set_fast_mode(false)`
    /// on release. While an override is set it WINS over the internal detector. The
    /// shell can return to the self-driving detector by calling `clear_fast_mode`.
    pub fn set_fast_mode(&mut self, on: bool) {
        self.fast_mode_override = Some(on);
    }

    /// Drop the explicit fast-mode override (B1) — return to the internal
    /// pan/zoom/presence motion detector.
    pub fn clear_fast_mode(&mut self) {
        self.fast_mode_override = None;
    }

    /// DEV-TOOLS: toggle the tile-boundary debug overlay (see
    /// `draw_tile_debug_overlay`). Off by default; the profiler flips it on to make
    /// ghost / stale / misplaced tiles visible directly on the canvas.
    pub fn set_debug_tiles(&mut self, on: bool) {
        self.debug_tiles = on;
    }

    /// DEV-TOOLS: toggle the phantom-pixel correctness probe (see the `phantom_check`
    /// field + `count_phantom_pixels`). Off by default — the per-tile re-bake +
    /// readback is costly. The profiler flips it on to measure on-screen content a
    /// clean render wouldn't produce (trails / ghosts / stale residue).
    pub fn set_phantom_check(&mut self, on: bool) {
        self.phantom_check = on;
    }

    /// End a gesture: clear ALL overlays (translation, box, corner — `clean()`
    /// returns the union of affected ids) and re-derive the affected subtrees'
    /// tiles so they re-rasterize against their committed values.
    pub fn clean_modifiers(&mut self) {
        let dirty_ids = self.modifiers.clean();
        for id in dirty_ids {
            update_subtree_tiles(self, id);
        }
    }

}
