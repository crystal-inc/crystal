use super::tile_space::zoom_step;
use super::tiles::update_subtrees_tiles;
use super::RenderState;
use crate::scene::chrome_state::{decode_chrome, ChromeState};
use skia_safe::{gpu, Surface};

use std::sync::atomic::{AtomicBool, Ordering};

/// Whether a [`RenderState::swap_screen`] is size-compatible: the incoming
/// surface must match the held screen EXACTLY (dimension changes route through
/// `resize_screen`, which owns tile/cache invalidation). Extracted as a pure
/// decision so the release-build mismatch guard is unit-testable without a live
/// GPU surface (a `swap_screen` mismatch panics under `debug_assert` in tests).
pub(crate) fn swap_screen_size_ok(old: (i32, i32), new: (i32, i32)) -> bool {
    old == new
}

/// One-shot warning for a release-build `swap_screen` size mismatch: the swap is
/// skipped, so this fires at most once to flag the caller bug without spamming.
fn warn_swap_screen_size_mismatch_once(old: (i32, i32), new: (i32, i32)) {
    static WARNED: AtomicBool = AtomicBool::new(false);
    if !WARNED.swap(true, Ordering::Relaxed) {
        eprintln!(
            "render-core: swap_screen size mismatch ({old:?} != {new:?}); swap skipped: \
             dimension changes must route through resize_screen"
        );
    }
}

/// INTERACTION FAST-MODE viewport ENGAGE threshold: pan magnitude (B1 flicker
/// fix). A `set_viewport` whose pan delta this frame is below this many DEVICE
/// pixels does NOT count as significant viewport motion (so it can't engage
/// fast-mode). Pan is stored in WORLD units, so the per-frame device-px delta is
/// `world_delta · scale · dpr` (the `viewport.factor()`). Tuned so a small nudge
/// (a 1–2 px scroll, a stray trackpad twitch) keeps effects drawing, while a real
/// continuous pan sweep (tens of device px per frame at 60 Hz) crosses it easily.
const FAST_MODE_PAN_DEVICE_PX: f32 = 6.0;

/// INTERACTION FAST-MODE viewport ENGAGE threshold: zoom magnitude (B1 flicker
/// fix). A `set_viewport` whose per-frame zoom log-ratio (`(scale/prev).ln().abs()`)
/// is below this does NOT count as significant viewport motion. Scale-invariant
/// (the log ratio means the same fractional step counts at any zoom level). Set
/// well ABOVE `SCALE_STABLE_EPS` (0.5%, the settle-detect epsilon) so a hair of
/// zoom, the slightest scroll-wheel tick, keeps effects drawing; a real zoom
/// sweep moves the scale several percent per frame and crosses it at once.
const FAST_MODE_ZOOM_RATIO: f32 = 0.03;

/// Sanity ceiling on `set_viewport`'s `scale` (P0 #15). Deliberately far above
/// any REAL zoom policy (the TS shell's own `clampZoom` caps at `MAX_ZOOM =
/// 256`): this crate stays product-agnostic and doesn't enforce UI zoom
/// limits. It exists solely to reject the "absurd but technically finite"
/// class of garbage the audit's `1e30` test case represents: `scale` is the
/// dominant multiplicative term feeding `factor = scale · dpr` and, through
/// it, `pan_dx = tx · factor` in `visible_interest_rects`; a sufficiently
/// extreme value there saturates the float→i32 tile-space casts even though
/// it's finite (confirmed while writing the P0 #15 regression test: `scale =
/// 1e30` reproducibly panics `tile_space.rs`'s tile-range math with "attempt
/// to subtract with overflow"). `visible_interest_rects` is ALSO hardened
/// with saturating arithmetic as defense-in-depth (so an extreme pan/surface
/// alone, without a matching extreme scale, can't reach the same crash), but
/// rejecting the obviously-nonsensical scale at the door keeps the viewport
/// itself from ever transiently holding it.
const MAX_SANE_SCALE: f32 = 1.0e6;

/// Sanity ceiling on `set_viewport`'s `w`/`h` (surface size in device px; P0
/// #15). Same rationale as `MAX_SANE_SCALE`, but for a DIFFERENT, structurally
/// distinct failure mode discovered while writing the P0 #15 regression test:
/// an absurd-but-finite `scale`/pan corrupts `min_x` AND `max_x` by roughly
/// the SAME amount (`pan_dx` shifts both), so they stay close together and the
/// resulting `TileRange` (while it could previously PANIC (fixed by
/// `visible_interest_rects`'s saturating arithmetic)) never actually spans
/// many tiles. An absurd `surface_w`/`surface_h` is different: it inflates
/// ONLY `max_x`/`max_y` (`max_x = surface_w - pan_dx`), so `min_col` stays
/// small while `max_col` saturates toward `i32::MAX`; a `TileRange`
/// genuinely spanning ~2 BILLION tiles, no panic needed to make it dangerous:
/// `range.tiles()` (or the eager `visible.tiles()` walk `blank_visible`
/// does unconditionally at the top of every `render()`) would try to iterate
/// it. No real backing surface is anywhere near this size, even a
/// many-monitor 16K canvas is a few tens of thousands of device px.
const MAX_SANE_SURFACE_PX: f32 = 1.0e5;

/// Sanity ceiling on `set_viewport`'s `dpr` (P0 #15, review tightening). `dpr`
/// multiplies into the same `factor = scale · dpr` as `scale`, so a huge finite
/// `dpr` reaches the tile-space casts exactly the way a huge `scale` would,
/// bounding `scale` alone leaves the product unbounded. Real device pixel
/// ratios top out around 3–4; 32 is far past any hardware while still rejecting
/// the garbage class. Non-positive `dpr` (0, negative) flips/collapses the
/// device mapping and has no legitimate caller, so it is rejected too.
const MAX_SANE_DPR: f32 = 32.0;

#[cfg(feature = "blood")]
#[repr(C)]
struct ViewportInput {
    x: f32,
    y: f32,
    scale: f32,
    width: f32,
    height: f32,
    dpr: f32,
}

#[cfg(feature = "blood")]
#[repr(C)]
struct ViewportLimits {
    max_scale: f32,
    max_surface_size: f32,
    max_dpr: f32,
    min_dpr: f32,
    significant_pan: f32,
    significant_zoom: f32,
}

#[cfg(feature = "blood")]
unsafe extern "C" {
    fn crystal_scene_viewport_change(
        previous: *const ViewportInput,
        next: *const ViewportInput,
        limits: *const ViewportLimits,
    ) -> u8;
}

#[cfg(feature = "blood")]
#[no_mangle]
extern "C" fn crystal_scene_platform_ln(value: f32) -> f32 {
    value.ln()
}

impl RenderState {
    /// Composition demand is independent of tile completion/explicit settles.
    /// An animating program on screen (see `program_live_visible`) asks for a
    /// frame every frame: its next logical frame repaints it at the next
    /// `time`. A pointer-reading program on screen (see
    /// `program_pointer_live_visible`) asks for one only while the pointer the
    /// next logical frame would sample differs from the current one's.
    pub fn needs_animation_frame(&self, now_ms: f64) -> bool {
        self.has_pending_animation_inputs() || self.has_time_driven_pixels(now_ms)
    }

    pub(crate) fn has_pending_animation_inputs(&self) -> bool {
        self.animation_instances_pending
            || self.growth_inputs_pending
            || self.resource_needs.animation_uploads_pending
            || self.program_pointer_pending()
    }

    pub(crate) fn has_time_driven_pixels(&self, now_ms: f64) -> bool {
        self.animation_player.growth.needs_frame
            || self.animation_player.needs_frame(now_ms)
            || self.program_live_visible > 0
    }

    /// Whether a pointer-reading program on screen would draw something new
    /// at the next logical frame.
    fn program_pointer_pending(&self) -> bool {
        self.program_pointer_live_visible > 0
            && self
                .program_pointer_frame
                .changes_with(self.program_pointer_input)
    }

    /// Publish the pointer programs read, in WORLD space (`flags`:
    /// `PROGRAM_POINTER_PRESENT`, `PROGRAM_POINTER_PRESSED`). It is sampled
    /// once, when the next logical frame opens. Changes nothing on screen by
    /// itself: only a pointer-reading program on screen turns it into a frame
    /// (`needs_animation_frame`). Returns whether it did.
    pub fn set_program_pointer(&mut self, world_x: f32, world_y: f32, flags: u32) -> bool {
        self.program_pointer_input =
            crate::render::programs::ProgramPointer::from_wire(world_x, world_y, flags);
        self.program_pointer_pending()
    }

    /// Pointer-reading program nodes on screen at the start of the current
    /// logical frame: while 0, a pointer move asks for no frame, so a host may
    /// skip waking its loop for one.
    pub fn program_pointer_live_visible(&self) -> u32 {
        self.program_pointer_live_visible
    }

    /// Whether a pointer-reading program MAY be on screen: one was counted at
    /// the current logical frame, or something that can change what is on
    /// screen was applied since that count was taken. Errs only toward "yes",
    /// so a host that skips waking for a pointer move when this is false never
    /// misses a program that came on screen.
    pub fn program_pointer_maybe_live(&self) -> bool {
        self.program_pointer_live_visible > 0 || self.program_pointer_unsettled
    }

    /// Something that can change which nodes are on screen was applied (the
    /// scene, the camera, a gesture modifier, the surface, a definition):
    /// [`program_pointer_maybe_live`](Self::program_pointer_maybe_live) answers
    /// "yes" until the next logical frame counts the programs again.
    pub fn note_program_visibility_change(&mut self) {
        self.program_pointer_unsettled = true;
    }

    /// Recreate the ON-SCREEN surface at a new framebuffer size, reusing the live
    /// GPU `DirectContext` + every offscreen pool (tiles / snapshots / fonts /
    /// assets live in the same context but are independent of the screen target,
    /// so they survive untouched: no re-decode, no re-bake, no cache flush).
    ///
    /// WHY THIS EXISTS. `set_viewport` updates `surface_w/h` for the CULL math, but
    /// the Skia `Surface` wraps a `BackendRenderTarget` baked at a FIXED size at
    /// init. When the canvas backing store resizes, that target is stale, so Skia
    /// keeps drawing into the old-sized region (content stops tracking the canvas:
    /// "the canvas does not change size after a resize"). The only other re-wrap paths
    /// (`init_gl` / `reinit_gl`) drop the WHOLE `RenderState`; this swaps ONLY the
    /// screen so a resize is cheap and cache-preserving.
    ///
    /// `build` is the platform-specific surface factory (the GL re-wrap lives in
    /// the emscripten `wasm_api` layer, so this method stays target-agnostic: the
    /// native bench can resize with a Metal/offscreen factory the same way). On a
    /// failed wrap the old surface is KEPT and `false` is returned. The next
    /// `render` recomposites the cached tiles onto the fresh (blank) surface via
    /// `blit_visible` (which runs every frame), and the larger viewport's
    /// newly-revealed tiles schedule through the normal visible-range path, so the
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
        self.scene_presentation.invalidate();
        self.note_program_visibility_change();
        self.coverage.clear();
        self.overlay_left_out = None;
        self.screen = screen;
        self.viewport.surface_w = width;
        self.viewport.surface_h = height;
        true
    }

    /// The on-screen surface's current pixel dimensions.
    pub fn screen_size(&self) -> (i32, i32) {
        (self.screen.width(), self.screen.height())
    }

    #[cfg(all(feature = "native-driver", not(target_os = "emscripten")))]
    pub(crate) fn set_frame_viewport(
        &mut self,
        values: [f32; 6],
        activation: u64,
        intent: u64,
        event_ms: Option<f64>,
    ) -> bool {
        let stamp = (activation, intent);
        if activation != 0 && stamp < self.viewport_intent {
            return false;
        }
        let [x, y, scale, w, h, dpr] = values;
        let changed = self.set_viewport(x, y, scale, w, h, dpr);
        let view = &self.viewport;
        // Match the request to what we accepted, before the drawing camera
        // rounded the pan. A stale stamp can let an older frame win.
        let accepted = values
            == [
                self.pushed_pan.0,
                self.pushed_pan.1,
                view.scale,
                view.surface_w,
                view.surface_h,
                view.dpr,
            ];
        let intent_changed = accepted && stamp > self.viewport_intent;
        if intent_changed {
            self.viewport_intent = stamp;
            self.viewport_event_ms = event_ms;
        }
        changed || intent_changed
    }

    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn screen_capture_camera_stamp(
        &self,
        owner: Option<crate::native_api::CameraActivation>,
    ) -> (u64, Option<f64>) {
        let (activation, intent) = self.viewport_intent;
        if owner.is_some_and(|(_, current)| current == activation) {
            (intent, self.viewport_event_ms)
        } else {
            (0, None)
        }
    }

    /// The camera of the last frame and the page behind the design.
    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn screen_capture_camera(
        &self,
    ) -> (
        crate::render::Viewport,
        Option<crate::render::BackgroundState>,
    ) {
        // The camera as the host sent it: the presenter compares it with the
        // host's newest one to tell whether the view has moved since.
        let (tx, ty) = self.pushed_pan;
        let camera = crate::render::Viewport {
            tx,
            ty,
            ..self.viewport
        };
        (camera, self.background.get().copied())
    }

    /// Whether the target paints the overlay of the next frames itself. Such a
    /// frame leaves it out. `held` is what the target keeps in memory for it.
    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn leave_overlay_out(&mut self, target_paints_it: bool, held: usize) {
        self.overlay_bytes_at_frame_start = held;
        if target_paints_it && !self.target_paints_overlay {
            self.coverage.clear();
        }
        self.target_paints_overlay = target_paints_it;
    }

    /// The overlay missing from the last frame.
    #[cfg(all(feature = "metal", target_os = "macos"))]
    pub(crate) fn overlay_left_out(&self) -> Option<&crate::render::overlay::Overlay> {
        self.overlay_left_out.as_ref()
    }

    #[cfg(all(test, feature = "metal", target_os = "macos"))]
    pub(crate) fn set_chrome_for_test(&mut self, chrome: ChromeState) {
        self.animation_instances_pending |= self.chrome.animations != chrome.animations;
        self.chrome = chrome.into();
    }

    /// The persistent screen a presenting target copies from. Its content is the
    /// last rendered frame; drawing into it is the renderer's job alone.
    pub fn screen_surface_mut(&mut self) -> &mut Surface {
        &mut self.screen
    }

    /// Replace the screen surface WITHOUT invalidating tiles/caches: the next
    /// render recomposes it completely. Dimension CHANGES must go through
    /// `resize_screen`, which owns the invalidation story. A mismatched size is a
    /// caller bug: debug builds panic; release keeps the old surface and warns once.
    pub fn swap_screen(&mut self, screen: Surface) {
        let old = (self.screen.width(), self.screen.height());
        let new = (screen.width(), screen.height());
        if !swap_screen_size_ok(old, new) {
            debug_assert!(
                false,
                "swap_screen is same-size only ({old:?} != {new:?}); use resize_screen for size changes"
            );
            warn_swap_screen_size_mismatch_once(old, new);
            return;
        }
        self.overlay_left_out = None;
        self.screen = screen;
    }

    /// Update the viewport (pan/zoom/dpr/surface-size).
    ///
    /// DEBOUNCE MODEL. This NO LONGER reindexes on a zoom-band crossing. During an
    /// active zoom (scale moving frame-to-frame) a band crossing would mean O(N)
    /// grid rebuilds every band, for a 50k-shape scene that is a ~34 ms spike per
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
    pub fn set_viewport(&mut self, x: f32, y: f32, scale: f32, w: f32, h: f32, dpr: f32) -> bool {
        #[cfg(feature = "blood")]
        {
            let previous = ViewportInput {
                x: self.pushed_pan.0,
                y: self.pushed_pan.1,
                scale: self.viewport.scale,
                width: self.viewport.surface_w,
                height: self.viewport.surface_h,
                dpr: self.viewport.dpr,
            };
            let next = ViewportInput {
                x,
                y,
                scale,
                width: w,
                height: h,
                dpr,
            };
            let limits = ViewportLimits {
                max_scale: MAX_SANE_SCALE,
                max_surface_size: MAX_SANE_SURFACE_PX,
                max_dpr: MAX_SANE_DPR,
                min_dpr: f32::EPSILON,
                significant_pan: FAST_MODE_PAN_DEVICE_PX,
                significant_zoom: FAST_MODE_ZOOM_RATIO,
            };
            // SAFETY: all three C-layout records are read-only borrows.
            match crate::blood::checked(|| unsafe {
                crystal_scene_viewport_change(&previous, &next, &limits)
            }) {
                0 => return false,
                1 => {}
                2 => self.fast_viewport_motion_this_frame = true,
                status => unreachable!("unknown Blood viewport status {status}"),
            }
        }
        #[cfg(not(feature = "blood"))]
        {
            // FAIL-SAFE on non-finite / absurd input (P0 #15), symmetric to
            // `world_to_tiles`'s existing NaN/inf guard (`tiles/grid.rs`). This
            // crate's other tile-space fail-safe for exactly this class of garbage.
            // `set_viewport` had NO such guard: an `inf`/`NaN` `scale` (or
            // `x`/`y`/`w`/`h`/`dpr`) saturates the downstream
            // `(coord / TILE_SIZE).floor() as i32` casts in `visible_interest_rects`;
            // worse, an `inf` pan can make `min_x` and `max_x` BOTH collapse to
            // `-inf` (or `+inf`), which cast to DIFFERENT i32 extremes (`i32::MIN`
            // vs `i32::MAX`) once `ceil_exclusive_tile`'s `- 1` is folded in,
            // producing a `TileRange` spanning ~i32::MIN..=i32::MAX: `range.tiles()`
            // would then try to iterate ~i32² tiles on the very next `render()`,
            // wedging the render thread (confirmed:
            // docs/render-core-audit/03-tiling.md, finding under "Luki i edge case'y").
            // `scale` and `w`/`h` are ALSO checked for a sane range, not just
            // finiteness; a huge but technically-finite value (the audit's own
            // `1e30` test case) drives the SAME tile-space casts to the SAME i32
            // extremes without ever tripping `is_finite()` (confirmed while writing
            // the P0 #15 regression test: `scale = 1e30` panics `tile_space.rs`'s
            // range math with "attempt to subtract with overflow"; an absurd `w`/`h`
            // alone doesn't panic post-fix, but still produces a `TileRange`
            // spanning ~2 BILLION tiles; see `MAX_SANE_SURFACE_PX`'s doc comment
            // for why that vector needs its OWN gate, not just `scale`'s). Reject
            // the whole bad frame at this single entry point and KEEP the previous
            // (last-known-good) viewport, rather than chase every downstream call
            // site individually: the same "malformed push keeps the previous"
            // contract `set_chrome` already uses for its own wire boundary.
            // (`visible_interest_rects` is ALSO hardened with saturating arithmetic
            // as defense-in-depth, so an extreme pan alone, without triggering
            // either sanity gate here, still can't panic; see its doc comment.)
            // `Range::contains` on `f32` uses plain `PartialOrd` comparisons, which
            // are always `false` against NaN, so `!(0.0..=MAX).contains(&w)` alone
            // already rejects NaN and (being upper-bounded) `+inf` too; no separate
            // `is_finite()` check needed for `w`/`h`.
            if !x.is_finite()
                || !y.is_finite()
                || !scale.is_finite()
                || scale <= 0.0
                || scale > MAX_SANE_SCALE
                || !(0.0..=MAX_SANE_SURFACE_PX).contains(&w)
                || !(0.0..=MAX_SANE_SURFACE_PX).contains(&h)
                || !(f32::EPSILON..=MAX_SANE_DPR).contains(&dpr)
            {
                return false;
            }

            if (
                self.pushed_pan.0,
                self.pushed_pan.1,
                self.viewport.scale,
                self.viewport.surface_w,
                self.viewport.surface_h,
                self.viewport.dpr,
            ) == (x, y, scale, w, h, dpr)
            {
                return false;
            }

            // INTERACTION FAST-MODE (B1, flicker fix): latch viewport motion ONLY when
            // it is SIGNIFICANT this frame; a large enough pan or zoom that the user is
            // plainly sweeping the view, not a 1px nudge / a hair of scroll. A tiny
            // movement must NOT drop effects (that was the 64 `saveLayers` flips). The
            // latch is read by `render`, which additionally requires the motion to be
            // SUSTAINED for a couple of frames before engaging (hysteresis), so even a
            // single significant-but-brief frame doesn't flip. Pan is stored in WORLD
            // units, so the device-px delta is `world_delta · factor` (scale·dpr); a
            // mid-zoom factor is fine here since the threshold is generous.
            let factor = (scale * dpr).max(f32::EPSILON);
            let pan_device_dx = (x - self.pushed_pan.0).abs() * factor;
            let pan_device_dy = (y - self.pushed_pan.1).abs() * factor;
            let pan_significant = pan_device_dx >= FAST_MODE_PAN_DEVICE_PX
                || pan_device_dy >= FAST_MODE_PAN_DEVICE_PX;
            let zoom_significant = if self.viewport.scale > 0.0 && scale > 0.0 {
                (scale / self.viewport.scale).ln().abs() >= FAST_MODE_ZOOM_RATIO
            } else {
                (scale - self.viewport.scale).abs() >= FAST_MODE_ZOOM_RATIO
            };
            if pan_significant || zoom_significant {
                self.fast_viewport_motion_this_frame = true;
            }
        }

        self.scene_presentation.invalidate();
        self.note_program_visibility_change();
        self.viewport.tx = x;
        self.viewport.ty = y;
        self.viewport.scale = scale;
        self.viewport.surface_w = w;
        self.viewport.surface_h = h;
        self.viewport.dpr = dpr;
        self.pushed_pan = (x, y);
        // Live band of the current scale: read (debounced) by `render`.
        self.zoom_step = zoom_step(scale);

        // The zoom-settle counter is RENDER-driven (`zoom_motion`, sampled in
        // `render`), NOT tracked here: a `set_viewport`-driven counter froze the moment
        // a zoom gesture's events stopped. So `set_viewport` no longer touches settle
        // state. It just records the live scale + bake anchor above.

        // NOTE: neither a within-band pan NOR a mid-sweep zoom clears
        // `self.pending`. Tiles are pan-invariant, and a zoom is now handled by
        // the stretch-blit while the grid stays at `baked_step`, so a Partial
        // continuation (which is indexed against `baked_step`) stays valid. The
        // ONLY thing that invalidates `pending` is the settle reindex itself,
        // which clears it where it rebuilds the grid (in `render`).
        true
    }

    /// Register one program definition from its registration payload (the
    /// shared contract's byte layout) and repaint every node already using its
    /// wire id: a definition may arrive after its usages, or replace one they
    /// paint with. Returns a `REGISTER_PROGRAM_*` status; a refusal is also a
    /// diagnostic on the program store.
    pub fn register_program(&mut self, bytes: &[u8]) -> i32 {
        use crate::render::programs::{
            decode_program_definition, program_definition_wire_id, REGISTER_PROGRAM_MALFORMED,
            REGISTER_PROGRAM_OK, REGISTER_PROGRAM_REFUSED,
        };
        let (wire_id, def) = match decode_program_definition(bytes) {
            Ok(decoded) => decoded,
            Err(reason) => {
                if let Some(wire_id) = program_definition_wire_id(bytes) {
                    self.programs
                        .report(wire_id, format!("malformed definition: {reason}"));
                }
                return REGISTER_PROGRAM_MALFORMED;
            }
        };
        let status = match self.programs.register(wire_id, def) {
            Ok(()) => REGISTER_PROGRAM_OK,
            Err(_) => REGISTER_PROGRAM_REFUSED,
        };
        // A refusal may have detached the previous definition, so its users
        // repaint either way.
        self.repaint_program_users(wire_id);
        status
    }

    /// Drain the program diagnostics recorded so far as bounded UTF-8 JSON
    /// (`[{"wireId":n,"message":"…"}]`); a second call returns `[]`.
    pub fn take_program_diagnostics(&mut self) -> Vec<u8> {
        self.programs.take_diagnostics_json()
    }

    /// Drop the definition behind `wire_id`; its users repaint without it.
    pub fn unregister_program(&mut self, wire_id: u32) {
        self.programs.unregister(wire_id);
        self.repaint_program_users(wire_id);
    }

    fn repaint_program_users(&mut self, wire_id: u32) {
        // A definition decides whether its users read the clock or the pointer.
        self.note_program_visibility_change();
        let users = self.program_users.users_of(wire_id);
        // An effect's declared bleed comes with its definition: restamp it
        // before the users re-project, so their tiles follow the new reach.
        for &id in &users {
            super::program_effects::stamp_program_bleed(self, id);
        }
        super::resource_needs::invalidate_resource_roots(self, users);
    }

    /// What programs read this frame. `frame` is the LOGICAL frame (see
    /// `program_frame_id`), so a stateful fill steps once however many tiles,
    /// and however many `Partial` renders, draw it.
    pub(crate) fn program_frame(&self) -> crate::render::programs::ProgramFrame {
        if self.programs_paused {
            // The frame an export at time 0 draws, keyed by the logical frame
            // so per-frame bakes still tell frames apart.
            return crate::render::programs::ProgramFrame {
                frame: self.program_frame_id,
                ..crate::render::programs::ExportPrograms::frame_at(0.0)
            };
        }
        let pointer = self.program_pointer_frame;
        crate::render::programs::ProgramFrame {
            frame: self.program_frame_id,
            time_s: self.program_time_s,
            pointer_world: pointer.current,
            prev_pointer_world: pointer.prev,
            pressed: pointer.pressed,
            frozen: false,
        }
    }

    /// TEST PROBE: the density (image pixels per node-local unit) node
    /// `node_id`'s program-effect content is currently baked at by the frame's
    /// pre-pass, if it is.
    pub fn program_effect_bake_density(&self, node_id: u32) -> Option<f32> {
        self.snapshot_pool
            .step_of(crate::render::snapshot_cache::SnapshotKey::ProgramEffect { node_id })
    }

    /// TEST PROBE: the nodes indexed as using program `wire_id`.
    pub fn program_users_of(&self, wire_id: u32) -> Vec<u32> {
        self.program_users.users_of(wire_id)
    }

    /// PRODUCTION chrome channel (7a.2): decode a per-frame chrome buffer and store
    /// it on `self.chrome` for the 7a.3 chrome pass to draw. The buffer is the
    /// dedicated chrome wire (NOT a scene delta), so this performs NO tile re-bake
    /// and NO dirtying: chrome is composited as a screen-space pass every frame,
    /// never baked into content tiles.
    ///
    /// PUSH POLICY:
    ///   * empty push (`buf` empty) → CLEAR chrome to default (nothing to draw).
    ///     The encoder sends this to dismiss all chrome at once.
    ///   * malformed non-empty push (decode fails) → KEEP the previous chrome and
    ///     ignore the buffer, so a single garbage push can't nuke valid chrome.
    pub fn set_chrome(&mut self, buf: &[u8]) -> bool {
        let next = if buf.is_empty() {
            ChromeState::default()
        } else {
            // Malformed push: keep the previous chrome (don't clear).
            let Ok(chrome) = decode_chrome(buf) else {
                return false;
            };
            chrome
        };
        if *self.chrome == next {
            return false;
        }
        if !next
            .selection
            .iter()
            .any(|selection| !selection.contour.is_empty())
        {
            self.coverage.clear();
        }
        if !self
            .animation_player
            .growth
            .reveals(&self.chrome.scene_reveals)
            .is_empty()
            && self.chrome.scene_reveals != next.scene_reveals
        {
            self.program_effect_occurrences.get_mut().discard_revealed();
            if next.scene_reveals.is_empty() {
                self.scene_reveal_region.clear();
                self.scene_presentation.finish();
            }
        }
        self.animation_instances_pending |= self.chrome.animations != next.animations;
        self.growth_inputs_pending |= self.chrome.frame_growth != next.frame_growth;
        self.chrome = next.into();
        true
    }

    /// PRODUCTION canvas-background channel (9b.5): set the document's canvas
    /// background; the page color + the dot/grid color (both 24-bit `0xRRGGBB`)
    /// plus the pattern byte (0 = dots, 1 = plain).
    /// Stored only, NO tile re-bake, NO dirtying: the background is a screen-space
    /// pass repainted every frame inside `blit_visible`. TS pushes this when
    /// `getCanvasBackground()` / the theme dot color changes (it's cheap + idle so
    /// re-pushing the same value is harmless).
    pub fn set_background(&mut self, bg_color: u32, dot_color: u32, pattern: u8) -> bool {
        self.background.set_from_wire(bg_color, dot_color, pattern)
    }

    /// Record an overlay whose representation will be chosen once all writes for
    /// this frame are known. Pure whole-root translations can stay in compose;
    /// every other overlay is resolved through the live-raster fallback.
    fn mark_modifier_changed(&mut self, id: u32) {
        self.pending_modifier_ids.insert(id);
    }

    /// Resolve pending modifier writes onto the ordinary live-raster path. This
    /// is the correctness fallback for box/corner edits, partial-root
    /// translations, and graph mutations that arrive during a gesture.
    pub(super) fn invalidate_pending_modifiers(&mut self) {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ModifierFlush,
        );
        if self.pending_modifier_ids.is_empty()
            && !self.modifier_group_changed
            && self.compositor_translation.is_none()
            && !self.direct_modifier_paint
        {
            return;
        }
        // Leaving a compositor-only translation for any live-raster path must
        // materialize every still-active translation, not only the id whose
        // latest write triggered the fallback. Otherwise a direct API caller
        // that mixes a group with one per-node override can leave the rest of
        // the group visually at its committed position.
        if self.pending_modifier_ids.is_empty()
            || self.compositor_translation.is_some()
            || self.direct_modifier_paint
        {
            self.pending_modifier_ids
                .extend(self.modifiers.active_translation_roots());
        }
        self.modifier_group_changed = false;
        let changed = std::mem::take(&mut self.pending_modifier_ids);
        self.compositor_translation = None;
        self.direct_modifier_paint = false;
        self.discard_direct_paint();
        self.compositor_uses_group = false;
        // Canonical cleanup reprojects the grid without rasterizing an overlay.
        // It must not poison the next gesture's representation indefinitely.
        let overlay_active = !self.modifiers.is_empty();
        self.modifier_tiles_live = overlay_active;
        self.content_epoch = self.content_epoch.wrapping_add(1);
        self.fast_presence_this_frame |= overlay_active;
        let applied = crate::scene::apply_delta_v2::AppliedDelta {
            upserted: changed.into_iter().collect(),
            ..Default::default()
        };
        update_subtrees_tiles(self, &applied.upserted);
        let variants = super::delta::stale_variants(self, &applied);
        // Overlay geometry does not change immutable structural variant facts.
        super::delta::invalidate_variants_and_repaint_instances(self, variants);
    }

    /// A direct group only changes the screen. A concurrent edit can leave its
    /// translation there, provided moving its sources cannot change another
    /// cached occurrence or the input to a program-effect bake.
    pub(super) fn can_keep_translation_direct(&self) -> bool {
        if self.modifier_tiles_live || !self.modifiers.is_pure_translation_group() {
            return false;
        }
        if self.pool.instance_count() == 0
            && self.variant_facts.is_empty()
            && self.snapshot_pool.is_empty()
            && !self.program_users.has_effect_hosts()
        {
            return true;
        }
        let retained: std::collections::HashSet<_> =
            self.snapshot_pool.retained_variant_ids().collect();
        crate::scene::shapes_pool::dependent_variant_roots(
            &self.pool,
            self.modifiers.active_translation_roots(),
            [],
            |id| {
                self.variant_facts.contains_key(&id)
                    || retained.contains(&id)
                    || self.program_users.is_effect_host(id)
            },
        )
        .is_empty()
    }

    pub(super) fn tiles_use_committed_geometry(&self) -> bool {
        self.direct_modifier_paint || self.compositor_translation.is_some()
    }

    pub(super) fn present_translation_directly(&mut self) {
        self.compositor_translation = None;
        self.compositor_uses_group = false;
        self.direct_modifier_paint = true;
        self.pending_modifier_ids.clear();
        self.modifier_group_changed = false;
    }

    /// Choose the cheapest correct representation once all writes for this frame
    /// are known. A pure, equal translation of every authored root can reuse the
    /// committed tile textures. A subset can draw the translated scene directly
    /// when no dependent cached output needs raster invalidation.
    pub(super) fn prepare_pending_modifiers_for_frame(&mut self) {
        if self.pending_modifier_ids.is_empty() && !self.modifier_group_changed {
            return;
        }
        if self.compositor_translation.is_some()
            && self.compositor_uses_group
            && self.pending_modifier_ids.is_empty()
        {
            if let Some(translation) = self.modifiers.translation_group_value() {
                self.compositor_translation = Some(translation);
                self.modifier_group_changed = false;
                return;
            }
        }
        if self.direct_modifier_paint
            && self.pending_modifier_ids.is_empty()
            && self.modifiers.is_pure_translation_group()
        {
            self.modifier_group_changed = false;
            return;
        }
        // Compositor tiles must represent the current canonical scene. A new
        // gesture may arrive after POSITION+CLEAN while its old raster is still
        // queued; in that case the existing direct ordered painter is complete.
        let canonical_tiles_ready = !self.grid.has_dirty()
            && self.rebake_tiles.is_empty()
            && self
                .pending
                .as_ref()
                .is_none_or(|pending| pending.is_empty())
            && self.inflight_metatile.is_none();
        let common = (!self.modifier_tiles_live && canonical_tiles_ready)
            .then(|| {
                self.modifiers
                    .common_translation_for_roots(self.pool.roots())
            })
            .flatten();
        if let Some(translation) = common {
            self.compositor_translation = Some(translation);
            self.direct_modifier_paint = false;
            self.discard_direct_paint();
            self.compositor_uses_group = self.modifiers.translation_group_value().is_some();
            self.pending_modifier_ids.clear();
            self.modifier_group_changed = false;
            return;
        }
        if self.can_keep_translation_direct() {
            self.present_translation_directly();
            return;
        }
        self.invalidate_pending_modifiers();
    }

    /// Whether the host has supplied the product-owned canvas background.
    pub fn has_background(&self) -> bool {
        self.background.is_ready()
    }

    /// Set a translation overlay on one shape (presence drag, no graph delta).
    /// Repeated setters are collected until render so a common translation of all
    /// authored roots can reuse committed tile textures. Partial or heterogeneous
    /// translations fall back to subtree reindexing before raster work consumes
    /// the frame.
    pub fn set_modifier(&mut self, id: u32, tx: f32, ty: f32) -> bool {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ModifierSet,
        );
        if !self.modifiers.set_modifier(id, tx, ty) {
            return false;
        }
        self.scene_presentation.resume();
        self.note_program_visibility_change();
        self.fast_presence_ended_this_frame = false;
        self.mark_modifier_changed(id);
        true
    }

    /// Start/replace a shared translation group. The id set crosses the host
    /// boundary once; subsequent frames call `update_modifier_group` with only
    /// the new translation.
    pub fn set_modifier_group(&mut self, ids: &[u32], tx: f32, ty: f32) -> bool {
        if ids.is_empty() {
            return false;
        }
        // Finish a previous CLEAN's canonical projection before a new group
        // installs its overlay. Otherwise direct admission would discard cleanup
        // ids and could leave formerly selected static nodes in old grid cells.
        if self.modifiers.is_empty() && !self.pending_modifier_ids.is_empty() {
            self.invalidate_pending_modifiers();
        }
        // Replacing a group is a semantic replacement. When the previous group
        // was already rasterized, its former members must be dirtied as well so
        // their old live pixels disappear. Compositor-only pixels never mutated
        // the tile cache, so there is nothing old to repair in that mode.
        let previously_rasterized_ids = self.modifier_tiles_live.then(|| {
            self.modifiers
                .active_translation_roots()
                .collect::<Vec<_>>()
        });
        let membership_revision = self.modifiers.translation_group_membership_revision();
        if !self.modifiers.set_translation_group(ids, tx, ty) {
            return false;
        }
        if self.modifiers.translation_group_membership_revision() != membership_revision {
            self.scene_presentation.clear();
            self.discard_direct_paint();
        }
        if let Some(previously_rasterized_ids) = previously_rasterized_ids {
            self.pending_modifier_ids.extend(previously_rasterized_ids);
        }
        self.pending_modifier_ids.extend(ids.iter().copied());
        self.modifier_group_changed = true;
        self.fast_presence_this_frame = true;
        self.scene_presentation.resume();
        self.note_program_visibility_change();
        self.fast_presence_ended_this_frame = false;
        true
    }

    pub fn update_modifier_group(&mut self, tx: f32, ty: f32) -> bool {
        if !self.modifiers.update_translation_group(tx, ty) {
            return false;
        }
        self.modifier_group_changed = true;
        self.fast_presence_this_frame = true;
        self.scene_presentation.resume();
        self.note_program_visibility_change();
        self.fast_presence_ended_this_frame = false;
        true
    }

    /// Set a full-box override on a shape (resize / rotate / scale gesture in
    /// flight, no graph delta): replaces the committed local box (position,
    /// size, rotation, shear and the mirror bit) while the gesture runs; a
    /// translation overlay still adds on top. The subtree is re-indexed so the
    /// dirty-tile footprint follows the live box.
    #[allow(clippy::too_many_arguments)]
    pub fn set_modifier_box(
        &mut self,
        id: u32,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rotation: f32,
        skew: f32,
        flip_horizontal: bool,
    ) -> bool {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ModifierBox,
        );
        if !self
            .modifiers
            .set_box(id, x, y, w, h, rotation, skew, flip_horizontal)
        {
            return false;
        }
        self.content_epoch = self.content_epoch.wrapping_add(1);
        // FAST-MODE (B1): a resize/rotate/scale gesture in flight; latch the
        // presence channel (immediate engage, see `set_modifier`).
        self.fast_presence_this_frame = true;
        self.scene_presentation.resume();
        self.note_program_visibility_change();
        self.fast_presence_ended_this_frame = false;
        self.mark_modifier_changed(id);
        true
    }

    /// Set a corner-radius override on a shape (corner-radius gesture in flight,
    /// no graph delta). Corner order `[tl, tr, br, bl]` (engine model). Radii
    /// don't change the shape's AABB, but the body re-rasterizes: re-index so
    /// the shape's current tiles are dirtied.
    pub fn set_modifier_corner(&mut self, id: u32, radii: [f32; 4]) -> bool {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ModifierCorner,
        );
        if !self.modifiers.set_corner(id, radii) {
            return false;
        }
        self.content_epoch = self.content_epoch.wrapping_add(1);
        // FAST-MODE (B1): a corner-radius gesture in flight; latch the presence
        // channel (immediate engage, see `set_modifier`).
        self.fast_presence_this_frame = true;
        self.scene_presentation.resume();
        self.note_program_visibility_change();
        self.fast_presence_ended_this_frame = false;
        self.mark_modifier_changed(id);
        true
    }

    /// EXPLICIT fast-mode override from the TS shell (B1). The core's internal
    /// motion detector (pan / zoom / presence) self-drives fast-mode by default;
    /// this lets the shell instead pin it directly off its own gesture lifecycle:
    /// `set_fast_mode(true)` on pointerdown of a pan/zoom/drag, `set_fast_mode(false)`
    /// on release. While an override is set it WINS over the internal detector. The
    /// shell can return to the self-driving detector by calling `clear_fast_mode`.
    pub fn set_fast_mode(&mut self, on: bool) {
        self.fast_mode_override = Some(on);
    }

    /// Drop the explicit fast-mode override (B1): return to the internal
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

    /// Pause or resume program animation on the canvas. Paused, every program
    /// draws its first frame (time 0, no pointer, a stateful fill's first
    /// state, as an export at time 0 does) and no program asks for a frame of
    /// its own. Resuming starts the clock and every state over. Every program
    /// user repaints when the setting changes.
    pub fn set_programs_paused(&mut self, paused: bool) {
        if self.programs_paused == paused {
            return;
        }
        self.programs_paused = paused;
        // Live states belong to the animation that was running; a resumed one
        // starts from its first frame on a fresh clock.
        self.programs.clear_states();
        self.program_clock_epoch_ms = None;
        self.note_program_visibility_change();
        let users: Vec<u32> = self.program_users.nodes().map(|(id, _)| id).collect();
        for &id in &users {
            super::program_effects::stamp_program_bleed(self, id);
        }
        super::resource_needs::invalidate_resource_roots(self, users);
    }

    /// Host policy: the time (ms) a motion channel (zoom, presence, viewport)
    /// must hold still to count as settled, in place of a render-tick count. A
    /// host that renders on its own thread needs it and wakes at
    /// `settle_due_ms`; one rendering once per input frame leaves it at `0.0`.
    /// Negative or non-finite values mean `0.0`.
    pub fn set_settle_quiet_ms(&mut self, ms: f64) {
        self.settle_clock = super::settle::SettleClock::from_quiet_ms(ms);
    }

    /// When a settle the last frame left open closes under a quiet-time clock:
    /// the host must render a frame then (to restore fidelity / re-tile a
    /// settled zoom). `None` when nothing is settling, or under a tick clock,
    /// whose frames report `Partial` instead.
    #[cfg(feature = "blood")]
    pub fn settle_due_ms(&self) -> Option<f64> {
        super::camera_frame::deadline(self)
    }

    #[cfg(not(feature = "blood"))]
    pub fn settle_due_ms(&self) -> Option<f64> {
        let clock = self.settle_clock;
        // Fast mode ends once BOTH channels rest.
        let fast_mode = (self.was_interacting && self.fast_mode_override.is_none())
            .then(|| {
                [&self.presence_motion, &self.viewport_motion]
                    .into_iter()
                    .filter_map(|channel| channel.quiet_until(clock))
                    .reduce(f64::max)
            })
            .flatten();
        let zoom = (!self.zoom_settled)
            .then(|| self.zoom_motion.quiet_until(clock))
            .flatten();
        let scale = (!self.scale_rests)
            .then(|| self.scale_motion.quiet_until(clock))
            .flatten();
        fast_mode
            .into_iter()
            .chain(zoom)
            .chain(scale)
            .reduce(f64::min)
    }

    /// DEV-TOOLS: toggle the phantom-pixel correctness probe (see the `phantom_check`
    /// field + `count_phantom_pixels`). Off by default: the per-tile re-bake +
    /// readback is costly. The profiler flips it on to measure on-screen content a
    /// clean render wouldn't produce (trails / ghosts / stale residue).
    pub fn set_phantom_check(&mut self, on: bool) {
        self.phantom_check = on;
    }

    /// End a gesture: clear ALL overlays (translation, box, corner: `clean()`
    /// returns the union of affected ids) and re-derive the affected subtrees'
    /// tiles so they re-rasterize against their committed values.
    pub fn clean_modifiers(&mut self) -> bool {
        #[cfg(debug_assertions)]
        let _scope = crate::diagnostics::functions::Scope::enter(
            crate::diagnostics::functions::Function::ModifierClean,
        );
        // End inferred presence quality, but keep the viewport detector and
        // explicit override intact. CLEAN is the only owner operation removing
        // overlays, and successful setters retain their IDs even for identity
        // transforms, so an empty/repeated CLEAN keeps its no-op return value.
        self.fast_presence_this_frame = false;
        self.fast_presence_ended_this_frame = true;
        self.presence_motion.end();
        if !self.modifiers.is_empty() {
            self.scene_presentation.finish();
        }
        let dirty_ids = self.modifiers.clean();
        if dirty_ids.is_empty() {
            return false;
        }
        self.note_program_visibility_change();
        self.compositor_translation = None;
        self.direct_modifier_paint = false;
        self.discard_direct_paint();
        self.compositor_uses_group = false;
        self.modifier_group_changed = false;
        if self.modifier_tiles_live {
            for id in dirty_ids {
                self.mark_modifier_changed(id);
            }
        } else {
            // The gesture never changed resident tile pixels. Pending writes can
            // simply disappear; the committed textures are already the right end
            // state and there is no cache entry to release.
            self.pending_modifier_ids.clear();
        }
        self.modifier_tiles_live = false;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::swap_screen_size_ok;

    #[test]
    #[cfg(all(feature = "metal", target_os = "macos"))]
    fn viewport_order_restarts_with_a_new_output_activation() {
        let target = crate::native_api::OffscreenTarget::build_metal(16, 16).expect("Metal target");
        let mut state = super::RenderState::new(target.ctx, target.screen, Default::default());
        let camera = |x| [x, 0., 1., 16., 16., 1.];

        assert!(state.set_frame_viewport(camera(1.), 7, 42, Some(11.)));
        assert_eq!(
            state.screen_capture_camera_stamp(Some((0, 7))),
            (42, Some(11.))
        );
        assert_eq!(state.screen_capture_camera_stamp(Some((0, 8))), (0, None));

        assert!(state.set_frame_viewport(camera(2.), 8, 1, None));
        assert!(!state.set_frame_viewport(camera(3.), 7, 43, Some(12.)));
        assert_eq!(state.viewport.tx, 2.);
        assert_eq!(state.screen_capture_camera_stamp(Some((0, 8))), (1, None));
    }

    #[test]
    #[cfg(all(feature = "metal", target_os = "macos"))]
    fn rounded_camera_still_advances_the_native_intent() {
        let target = crate::native_api::OffscreenTarget::build_metal(16, 16).expect("Metal target");
        let viewport = crate::render::Viewport {
            scale: 0.83,
            ..Default::default()
        };
        let mut state = super::RenderState::new(target.ctx, target.screen, viewport);
        crate::testing::configure_test_background(&mut state);
        let camera = |x| [x, 0., 0.83, 16., 16., 1.];
        assert!(state.set_frame_viewport(camera(0.), 7, 40, None));
        // A whole 505 CSS pixels. The host divides in f64 before the
        // conversion to f32, while the device snaps in f32.
        let x = (505.0_f64 / 0.83) as f32;
        assert_ne!(x, 505.0_f32 / 0.83);
        assert!(state.set_frame_viewport(camera(x), 7, 41, None));
        state.render(1000., &crate::render::InstantClock::new());
        // Republishing the same values skips the write and leaves the
        // rounded drawing camera in place. The new intent must still win.
        assert!(state.set_frame_viewport(camera(x), 7, 42, Some(11.)));
        assert_eq!(
            state.screen_capture_camera_stamp(Some((0, 7))),
            (42, Some(11.))
        );
        assert!(!state.set_frame_viewport(camera(9.), 7, 41, None));
        assert!(!state.set_frame_viewport(camera(f32::NAN), 7, 43, None));
        assert_eq!(state.screen_capture_camera_stamp(Some((0, 7))).0, 42);
    }

    #[test]
    fn swap_screen_size_ok_accepts_same_size_only() {
        // Same dimensions → the swap is sound (per-frame drawable rotation).
        assert!(swap_screen_size_ok((256, 256), (256, 256)));
        assert!(swap_screen_size_ok((1, 1), (1, 1)));
        // Any mismatch (width, height, or both) → reject: it must route through
        // resize_screen, which owns tile/cache invalidation.
        assert!(!swap_screen_size_ok((256, 256), (256, 255)));
        assert!(!swap_screen_size_ok((256, 256), (255, 256)));
        assert!(!swap_screen_size_ok((256, 256), (512, 512)));
    }
}
